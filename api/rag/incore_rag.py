"""InCoreRAG — singleton InMemoryVectorStore for TornadoNet triage assistant.

Corpus: 8 knowledge layers (standards, archetypes, fragility, codes, reporting,
rapid_assessment, reconnaissance, model_context) + any PDFs in docs/knowledge_base/.

Embeddings: HuggingFace all-MiniLM-L6-v2 by default; set RAG_EMBEDDING_PROVIDER=openai to
switch to text-embedding-3-small (requires OPENAI_API_KEY).
"""

import os
import json
import hashlib
import logging
import threading
from pathlib import Path
from typing import Optional

from langchain_core.documents import Document
from langchain_core.vectorstores import InMemoryVectorStore
from langchain_text_splitters import RecursiveCharacterTextSplitter

logger = logging.getLogger(__name__)

# ── Knowledge base PDF directory ───────────────────────────────────────────────
_KB_DIR = Path(__file__).parent.parent.parent / "docs" / "knowledge_base"

# Embedded index cache: rebuilt only when the corpus or embedding provider changes.
_CACHE_DIR = Path(__file__).parent.parent.parent / "data" / "rag_cache"

# ── Corpus modules ─────────────────────────────────────────────────────────────
from api.rag.corpus import standards, archetypes, fragility, codes, reporting, rapid_assessment, reconnaissance, model_context

_CORPUS_MODULES = [
    standards,
    archetypes,
    fragility,
    codes,
    reporting,
    rapid_assessment,
    reconnaissance,
    model_context,
]


def _build_embeddings():
    provider = os.environ.get("RAG_EMBEDDING_PROVIDER", "huggingface").lower()
    if provider == "openai":
        from langchain_openai import OpenAIEmbeddings
        logger.info("[RAG] Using OpenAI embeddings (text-embedding-3-small)")
        return OpenAIEmbeddings(
            model="text-embedding-3-small",
            api_key=os.environ.get("OPENAI_API_KEY") or None,
        )
    from langchain_huggingface import HuggingFaceEmbeddings
    logger.info("[RAG] Using HuggingFace embeddings (all-MiniLM-L6-v2)")
    return HuggingFaceEmbeddings(model_name="all-MiniLM-L6-v2")


def _load_corpus_docs() -> list[Document]:
    splitter = RecursiveCharacterTextSplitter(chunk_size=400, chunk_overlap=60)
    docs: list[Document] = []

    # Inline corpus modules
    for module in _CORPUS_MODULES:
        text = module.TEXT.strip()
        meta = dict(module.SOURCE_META)
        chunks = splitter.split_text(text)
        for chunk in chunks:
            docs.append(Document(page_content=chunk, metadata=meta))

    # PDF files from docs/knowledge_base/
    if _KB_DIR.exists():
        try:
            from langchain_community.document_loaders import PyPDFLoader
        except ImportError:
            logger.warning("[RAG] pypdf not installed — skipping PDF knowledge base loading.")
            return docs

        for pdf_path in sorted(_KB_DIR.glob("*.pdf")):
            try:
                loader = PyPDFLoader(str(pdf_path))
                pages = loader.load()
                for page in pages:
                    page.metadata.setdefault("source", pdf_path.stem)
                    page.metadata.setdefault("url", "")
                    page.metadata.setdefault("doc_type", "pdf_upload")
                    page.metadata.setdefault("year", 0)
                chunks = splitter.split_documents(pages)
                docs.extend(chunks)
                logger.info(f"[RAG] Loaded {len(chunks)} chunks from {pdf_path.name}")
            except Exception as exc:
                logger.warning(f"[RAG] Failed to load {pdf_path.name}: {exc}")

    logger.info(f"[RAG] Total corpus: {len(docs)} chunks from {len(_CORPUS_MODULES)} modules + PDFs")
    return docs


class InCoreRAG:
    """Singleton RAG store for TornadoNet triage assistant."""

    _instance: Optional["InCoreRAG"] = None
    _lock = threading.Lock()

    def __init__(self, store: InMemoryVectorStore) -> None:
        self._store = store

    @classmethod
    def get(cls) -> "InCoreRAG":
        # Lock so the startup warm-up and the first request don't both build the index.
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = cls._build()
        return cls._instance

    @classmethod
    def ready(cls) -> bool:
        """True once the index is loaded. Requests check this so a chat never waits for an index build."""
        return cls._instance is not None

    @staticmethod
    def _units():
        """Each source document is a unit with its own embedding cache, so editing one note or adding one
        PDF only embeds that document. Yields (cache key, loader returning Documents)."""
        splitter = RecursiveCharacterTextSplitter(chunk_size=400, chunk_overlap=60)
        prov = os.environ.get("RAG_EMBEDDING_PROVIDER", "huggingface").lower()
        for module in _CORPUS_MODULES:
            text, meta = module.TEXT.strip(), dict(module.SOURCE_META)
            key = hashlib.sha256((prov + text + json.dumps(meta, sort_keys=True, default=str)).encode()).hexdigest()[:20]
            yield key, (lambda text=text, meta=meta: [Document(page_content=c, metadata=meta) for c in splitter.split_text(text)])
        if _KB_DIR.exists():
            try:
                from langchain_community.document_loaders import PyPDFLoader
            except ImportError:
                logger.warning("[RAG] pypdf not installed: skipping PDF knowledge base loading.")
                return
            for pdf in sorted(_KB_DIR.glob("*.pdf")):
                st = pdf.stat()
                key = hashlib.sha256(f"{prov}|{pdf.name}|{st.st_size}|{int(st.st_mtime)}".encode()).hexdigest()[:20]
                def load(pdf=pdf):
                    pages = PyPDFLoader(str(pdf)).load()
                    for page in pages:
                        page.metadata.setdefault("source", pdf.stem)
                        page.metadata.setdefault("url", "")
                        page.metadata.setdefault("doc_type", "pdf_upload")
                        page.metadata.setdefault("year", 0)
                    return splitter.split_documents(pages)
                yield key, load

    @classmethod
    def _build(cls) -> "InCoreRAG":
        embeddings = _build_embeddings()
        unit_dir = _CACHE_DIR / "units"
        unit_dir.mkdir(parents=True, exist_ok=True)
        store = InMemoryVectorStore(embedding=embeddings)
        used, n_new = set(), 0
        for key, load in cls._units():
            used.add(key)
            path = unit_dir / f"{key}.json"
            rows = None
            if path.exists():
                try:
                    rows = json.loads(path.read_text())
                except Exception:
                    rows = None
            if rows is None:
                try:
                    docs = load()
                except Exception as exc:
                    logger.warning(f"[RAG] Could not load a knowledge-base document: {exc}")
                    continue
                vectors = embeddings.embed_documents([d.page_content for d in docs]) if docs else []
                rows = [{"text": d.page_content, "metadata": d.metadata, "vector": v} for d, v in zip(docs, vectors)]
                try:
                    path.write_text(json.dumps(rows))
                except Exception as exc:
                    logger.warning(f"[RAG] Could not cache a document's embeddings: {exc}")
                n_new += 1
            for r in rows:
                rid = hashlib.sha256((key + r["text"]).encode()).hexdigest()[:24]
                store.store[rid] = {"id": rid, "vector": r["vector"], "text": r["text"], "metadata": r["metadata"]}
        # Drop caches of documents that no longer exist, and the old whole-index cache files.
        for f in unit_dir.glob("*.json"):
            if f.stem not in used:
                f.unlink(missing_ok=True)
        for old in _CACHE_DIR.glob("store_*.json"):
            old.unlink(missing_ok=True)
        logger.info(f"[RAG] Index ready: {len(store.store)} chunks, {n_new} document(s) embedded now, the rest from cache.")
        return cls(store)

    def retrieve(self, query: str, k: int = 4) -> tuple[str, list[dict]]:
        """Return (formatted_context, [citation_dicts]) for the top-k chunks."""
        if not query.strip():
            return "", []

        results: list[Document] = self._store.similarity_search(query, k=k)

        context_parts: list[str] = []
        seen_sources: set[str] = set()
        citations: list[dict] = []

        for doc in results:
            context_parts.append(doc.page_content)
            src = doc.metadata.get("source", "")
            if "/" in src or src.lower().endswith(".pdf"):
                src = Path(src).stem              # a document name, never a local file path
            url = doc.metadata.get("url", "")
            doc_type = doc.metadata.get("doc_type", "")
            if src and src not in seen_sources:
                seen_sources.add(src)
                citations.append({"source": src, "url": url, "doc_type": doc_type})

        context = "\n\n---\n\n".join(context_parts)
        return context, citations

    def as_retriever_tool(self):
        """Return a LangChain Tool wrapping this store for use in ReAct agents."""
        from langchain_core.tools import tool

        store = self._store

        @tool
        def incore_knowledge_base(query: str) -> str:
            """Search the TORAL knowledge base: the TORAL and TornadoNet papers (models, dataset,
            accuracy), IN-CORE damage-state criteria, ATC-20, the EF scale, and NIST and FEMA documents
            on tornado investigations, design and Hazus."""
            results = store.similarity_search(query, k=4)
            parts = []
            for doc in results:
                src = doc.metadata.get("source", "")
                if "/" in src or src.lower().endswith(".pdf"):
                    src = Path(src).stem
                url = doc.metadata.get("url", "")
                citation = f" [{src}]({url})" if url else (f" [{src}]" if src else "")
                parts.append(f"{doc.page_content}{citation}")
            return "\n\n".join(parts) if parts else "No relevant content found."

        return incore_knowledge_base
