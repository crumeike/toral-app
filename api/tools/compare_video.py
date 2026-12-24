"""Side-by-side comparison video: TornadoNet (RT-DETR-L ordinal) vs TORAL (RT-DETR-L + DINOv2 grader).

Both models see the same frames at the same 0.25 confidence threshold and are drawn with the same
annotate() style. Test-split segments show the ground-truth building count, and the closing card
reports totals over the whole test split (matched at IoU >= 0.5), so nothing on screen is hand-picked.

usage: python -m api.tools.compare_video <dataset_root> <video.mp4> <out.mp4> [--w 1920]
"""
import argparse, glob, json, os, random, time
import cv2, numpy as np
from PIL import Image, ImageDraw, ImageFont

from api.main import load_model, DEVICE, DS_LABELS
from api.toral_pipeline import ToralPipeline, annotate

MODEL_TO_RANK = [1, 2, 3, 4, 0]
DS_COLORS = ["#4a9e6b", "#e6b800", "#e8883a", "#d44e2a", "#8b1a1a"]
CONF = 0.25
import matplotlib
FONT_DIR = os.path.join(os.path.dirname(matplotlib.__file__), "mpl-data", "fonts", "ttf")
BG, CARD, INK, INK2, INK3 = (16, 17, 20), (28, 29, 33), (245, 245, 247), (174, 174, 178), (120, 120, 126)
BLUE, TEAL = (10, 132, 255), (48, 209, 88)


def font(size, bold=False):
    return ImageFont.truetype(os.path.join(FONT_DIR, "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"), size)


def hex_rgb(h):
    h = h.lstrip("#"); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


class Models:
    def __init__(self):
        self.tn = load_model("rtdetr-ord")
        self.toral = ToralPipeline.get(DEVICE)

    def tornadonet(self, img):
        r = self.tn(img, conf=CONF, iou=0.5, agnostic_nms=True, verbose=False, device=DEVICE)[0]
        out = []
        for b in (r.boxes or []):
            ds = DS_LABELS[int(b.cls[0])]
            out.append({"bbox_xyxy": [float(v) for v in b.xyxy[0]], "ds_id": ds["id"], "ds_rank": int(ds["id"][2]),
                        "ds_color": ds["color"], "confidence": float(b.conf[0])})
        return out

    def toral_dets(self, img):
        return self.toral.predict(img, conf_threshold=CONF)[0]


def iou(a, b):
    x1, y1, x2, y2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, x2 - x1) * max(0, y2 - y1)
    return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter + 1e-9)


def match(dets, gts):
    """Greedy IoU>=0.5 matching by confidence. Returns [(pred_rank, true_rank)]."""
    used, pairs = set(), []
    for d in sorted(dets, key=lambda d: -d["confidence"]):
        best, bi = 0.5, -1
        for i, (_, g) in enumerate(gts):
            if i not in used:
                v = iou(d["bbox_xyxy"], g)
                if v >= best: best, bi = v, i
        if bi >= 0:
            used.add(bi); pairs.append((d["ds_rank"], gts[bi][0]))
    return pairs


def load_gt(root, path, W, H):
    lab = os.path.join(root, "test", "labels", os.path.splitext(os.path.basename(path))[0] + ".txt")
    gts = []
    for line in open(lab).read().split("\n"):
        if line.strip():
            c, x, y, w, h = map(float, line.split()[:5])
            gts.append((MODEL_TO_RANK[int(c)], ((x - w / 2) * W, (y - h / 2) * H, (x + w / 2) * W, (y + h / 2) * H)))
    return gts


def split_stats(m, root, cache):
    if os.path.exists(cache):
        return json.load(open(cache))
    imgs = sorted(glob.glob(os.path.join(root, "test", "images", "*")))
    acc = {k: {"pred": 0, "matched": 0, "exact": 0, "abs_err": 0} for k in ("tornadonet", "toral")}
    n_gt = 0
    for k, p in enumerate(imgs):
        img = cv2.imread(p); H, W = img.shape[:2]; gts = load_gt(root, p, W, H); n_gt += len(gts)
        for name, dets in (("tornadonet", m.tornadonet(img)), ("toral", m.toral_dets(img))):
            pairs = match(dets, gts); a = acc[name]
            a["pred"] += len(dets); a["matched"] += len(pairs)
            a["exact"] += sum(p == t for p, t in pairs); a["abs_err"] += sum(abs(p - t) for p, t in pairs)
        if k % 100 == 0: print(f"  test split {k}/{len(imgs)}", flush=True)
    out = {"images": len(imgs), "buildings": n_gt, **acc}
    json.dump(out, open(cache, "w"), indent=1)
    return out


class Canvas:
    def __init__(self, W):
        self.W, self.H = W, W * 9 // 16
        s = self.W / 1920
        self.s = s
        self.f_title, self.f_h, self.f_b, self.f_s, self.f_big = font(int(40 * s), True), font(int(30 * s), True), font(int(24 * s)), font(int(20 * s)), font(int(64 * s), True)
        self.gut = int(28 * s)
        self.pw = (self.W - 3 * self.gut) // 2
        self.ph = self.pw * 9 // 16
        block = int(64 * s) + self.ph + int(56 * s)                 # header + image + legend
        self.top = max(int(140 * s), (self.H - block) // 2 + int(20 * s))

    def frame(self, title, sub):
        im = Image.new("RGB", (self.W, self.H), BG); d = ImageDraw.Draw(im)
        d.text((self.gut, int(30 * self.s)), title, font=self.f_title, fill=INK)
        d.text((self.gut, int(80 * self.s)), sub, font=self.f_s, fill=INK2)
        return im, d

    def pane(self, im, d, x, img_bgr, dets, name, model_line, accent, gt=None):
        h0, w0 = img_bgr.shape[:2]
        sc = min(self.pw / w0, self.ph / h0)
        rw, rh = int(w0 * sc), int(h0 * sc)
        small = cv2.resize(img_bgr, (rw, rh), interpolation=cv2.INTER_AREA)
        sdets = [{**dd, "bbox_xyxy": [v * sc for v in dd["bbox_xyxy"]]} for dd in dets]
        ann = cv2.cvtColor(annotate(small, sdets), cv2.COLOR_BGR2RGB)
        y = self.top + int(64 * self.s)
        stage = Image.new("RGB", (self.pw, self.ph), (0, 0, 0)); stage.paste(Image.fromarray(ann), ((self.pw - rw) // 2, (self.ph - rh) // 2))
        im.paste(stage, (x, y))
        # header: model name + count
        d.rounded_rectangle((x, self.top, x + int(10 * self.s), self.top + int(44 * self.s)), radius=int(4 * self.s), fill=accent)
        d.text((x + int(22 * self.s), self.top - int(2 * self.s)), name, font=self.f_h, fill=INK)
        d.text((x + int(22 * self.s), self.top + int(34 * self.s)), model_line, font=self.f_s, fill=INK3)
        n = len(dets)
        label = f"{n} building{'s' if n != 1 else ''}" + (f", {gt[0]} of {gt[1]} found" if gt else "")
        tw = d.textlength(label, font=self.f_b)
        d.text((x + self.pw - tw, self.top + int(6 * self.s)), label, font=self.f_b, fill=INK)
        # damage-state distribution under the image
        yb = y + self.ph + int(22 * self.s)
        counts = [sum(1 for dd in dets if dd["ds_rank"] == r) for r in range(5)]
        cx = x
        for r in range(5):
            d.ellipse((cx, yb + int(6 * self.s), cx + int(14 * self.s), yb + int(20 * self.s)), fill=hex_rgb(DS_COLORS[r]))
            t = f"DS{r}  {counts[r]}"
            d.text((cx + int(22 * self.s), yb), t, font=self.f_b, fill=INK if counts[r] else INK3)
            cx += int(22 * self.s) + int(d.textlength(t, font=self.f_b)) + int(30 * self.s)

    def footer(self, d, text):
        d.text((self.gut, self.H - int(52 * self.s)), text, font=self.f_s, fill=INK3)

    def card(self, lines):
        im = Image.new("RGB", (self.W, self.H), BG); d = ImageDraw.Draw(im)
        total = sum(f.size + int(22 * self.s) for _, f, _ in lines)
        y = (self.H - total) // 2
        for text, f, col in lines:
            tw = d.textlength(text, font=f); d.text(((self.W - tw) / 2, y), text, font=f, fill=col); y += f.size + int(22 * self.s)
        return im


def to_bgr(im):
    return cv2.cvtColor(np.asarray(im), cv2.COLOR_RGB2BGR)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("root"); ap.add_argument("video"); ap.add_argument("out")
    ap.add_argument("--w", type=int, default=1920); ap.add_argument("--fps", type=int, default=15)
    ap.add_argument("--stills", type=int, default=8)
    a = ap.parse_args()
    t0 = time.time()
    m = Models(); C = Canvas(a.w)
    stats = split_stats(m, a.root, os.path.splitext(a.out)[0] + "_stats.json")
    vw = cv2.VideoWriter(a.out, cv2.VideoWriter_fourcc(*"avc1"), a.fps, (C.W, C.H))
    hold = lambda im, sec: [vw.write(to_bgr(im)) for _ in range(int(sec * a.fps))]
    TN = ("TornadoNet", "One-stage RT-DETR-L with ordinal supervision", (142, 142, 147))
    TO = ("TORAL", "Two-stage RT-DETR-L detector with a DINOv2 damage grader", BLUE)
    foot = f"Same frames, same {CONF:.2f} confidence threshold, same drawing. Colours follow IN-CORE damage states DS0 (none) to DS4 (complete)."

    hold(C.card([("TornadoNet vs TORAL", C.f_big, INK),
                 ("The same street-view frames through both models, side by side", C.f_b, INK2)]), 2.5)

    # 1) drive video
    cap = cv2.VideoCapture(a.video); i = 0
    while True:
        ok, fr = cap.read()
        if not ok: break
        i += 1
        if i % 2: continue
        im, d = C.frame("Drive survey video", "Dash-camera footage from 22 December 2021, every second frame")
        C.pane(im, d, C.gut, fr, m.tornadonet(fr), *TN)
        C.pane(im, d, 2 * C.gut + C.pw, fr, m.toral_dets(fr), *TO)
        C.footer(d, foot); vw.write(to_bgr(im))
    cap.release()

    # 2) test-split stills, chosen by rule (seeded sample of images with 3+ labelled buildings)
    imgs = sorted(glob.glob(os.path.join(a.root, "test", "images", "*")))
    pool = [p for p in imgs if sum(1 for l in open(os.path.join(a.root, "test", "labels", os.path.splitext(os.path.basename(p))[0] + ".txt")) if l.strip()) >= 3]
    random.Random(0).shuffle(pool)
    for p in pool[:a.stills]:
        img = cv2.imread(p); H, W = img.shape[:2]; gts = load_gt(a.root, p, W, H)
        tn, to = m.tornadonet(img), m.toral_dets(img)
        im, d = C.frame(f"Held-out test image with {len(gts)} labelled buildings", "Not seen in training. A building counts as found when a box overlaps its label at IoU 0.5 or more")
        C.pane(im, d, C.gut, img, tn, *TN, gt=(len(match(tn, gts)), len(gts)))
        C.pane(im, d, 2 * C.gut + C.pw, img, to, *TO, gt=(len(match(to, gts)), len(gts)))
        C.footer(d, foot); hold(im, 2.6)

    # 3) totals over the whole test split
    def lines(k):
        s = stats[k]; n = s["matched"]
        found = f"Found {n} of {stats['buildings']} labelled buildings ({100 * n / stats['buildings']:.1f}%). Drew {s['pred']} boxes, {100 * n / max(s['pred'], 1):.1f}% on a labelled building"
        dmg = f"Damage state on the buildings found: exact {100 * s['exact'] / max(n, 1):.1f}%, mean error {s['abs_err'] / max(n, 1):.2f} states"
        return found, dmg
    tn_f, tn_d = lines("tornadonet"); to_f, to_d = lines("toral")
    hold(C.card([(f"Whole test split: {stats['images']} images, {stats['buildings']} labelled buildings", C.f_h, INK),
                 ("TornadoNet", C.f_h, (174, 174, 178)), (tn_f, C.f_b, INK2), (tn_d, C.f_b, INK2),
                 ("TORAL", C.f_h, BLUE), (to_f, C.f_b, INK), (to_d, C.f_b, INK),
                 ("Boxes not on a labelled building are either false detections or buildings the labels left out.", C.f_s, INK3)]), 7)
    vw.release()
    print(f"wrote {a.out} in {time.time() - t0:.0f}s")
    print(json.dumps(stats, indent=1))


if __name__ == "__main__":
    main()
