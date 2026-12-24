"""Check the app's TORAL pipeline on the TORAL test split: detector-only vs. TORAL (fused) grading
on the same matched buildings (IoU >= 0.5). Usage: python -m api.tools.eval_toral <dataset_root>"""
import sys, glob, os, time
import cv2, numpy as np, torch
from api.toral_pipeline import ToralPipeline, RANK_TO_MODEL

MODEL_TO_RANK = [1, 2, 3, 4, 0]
NESTED = os.environ.get('TORAL_NESTED', '1') != '0'   # TORAL_NESTED=0 compares without nested-box suppression


def iou(a, b):
    x1, y1, x2, y2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, x2 - x1) * max(0, y2 - y1)
    return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter + 1e-9)


def main(root):
    dev = 'mps' if torch.backends.mps.is_available() else ('cuda' if torch.cuda.is_available() else 'cpu')
    p = ToralPipeline.get(dev)
    det_err, fus_err, n_gt, n_pred = [], [], 0, 0
    t0 = time.time()
    imgs = sorted(glob.glob(os.path.join(root, 'test', 'images', '*')))
    for k, path in enumerate(imgs):
        img = cv2.imread(path); H, W = img.shape[:2]
        lab = os.path.join(root, 'test', 'labels', os.path.splitext(os.path.basename(path))[0] + '.txt')
        gts = []
        for line in open(lab).read().split('\n'):
            if line.strip():
                c, x, y, w, h = map(float, line.split()[:5])
                gts.append((MODEL_TO_RANK[int(c)], ((x - w / 2) * W, (y - h / 2) * H, (x + w / 2) * W, (y + h / 2) * H)))
        n_gt += len(gts)
        dets, _ = p.predict(img, suppress_nested=NESTED)
        n_pred += len(dets)
        used = set()
        for d in sorted(dets, key=lambda d: -d['toral']['box_confidence']):
            best, bi = 0.5, -1
            for i, (_, g) in enumerate(gts):
                if i not in used:
                    v = iou(d['bbox_xyxy'], g)
                    if v >= best: best, bi = v, i
            if bi < 0: continue
            used.add(bi)
            true = gts[bi][0]
            det_rank = ['DS0', 'DS1', 'DS2', 'DS3', 'DS4'].index(d['toral']['detector_ds'])
            det_err.append(abs(det_rank - true)); fus_err.append(abs(d['ds_rank'] - true))
        if k % 100 == 0: print(f'{k}/{len(imgs)} images, {len(det_err)} matched', flush=True)
    de, fe = np.array(det_err), np.array(fus_err)
    print(f'\nimages {len(imgs)}, ground-truth buildings {n_gt}, predictions {n_pred}, matched {len(de)}, {time.time() - t0:.0f}s')
    print(f'nested-box suppression {"on" if NESTED else "off"}, precision {len(de) / max(n_pred, 1):.3f}, recall {len(de) / max(n_gt, 1):.3f}')
    print(f'detector only : MAOE {de.mean():.3f}, exact {100 * (de == 0).mean():.1f}%, within one {100 * (de <= 1).mean():.1f}%')
    print(f'TORAL (fused) : MAOE {fe.mean():.3f}, exact {100 * (fe == 0).mean():.1f}%, within one {100 * (fe <= 1).mean():.1f}%')
    rng = np.random.default_rng(0); diffs = []
    for _ in range(2000):
        idx = rng.integers(0, len(de), len(de)); diffs.append(fe[idx].mean() - de[idx].mean())
    lo, hi = np.percentile(diffs, [2.5, 97.5])
    print(f'MAOE change (TORAL - detector): {fe.mean() - de.mean():+.3f}  95% bootstrap CI [{lo:+.3f}, {hi:+.3f}]')


if __name__ == '__main__':
    main(sys.argv[1])
