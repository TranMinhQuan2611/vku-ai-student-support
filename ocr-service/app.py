import asyncio
import hashlib
import os
import re
import shutil
import subprocess
import tempfile
import time
import unicodedata

from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool


# ==========================================
# APPLICATION CONFIGURATION
# ==========================================

app = FastAPI(
    title="VKU Official PDF OCR Service",
    description="Vietnamese PDF OCR for VKU Knowledge Base",
    version="1.0.0"
)

MAX_FILE_SIZE = 20 * 1024 * 1024
MAX_PAGES = 50

OCR_DPI = 300
OCR_LANGUAGE = "vie+eng"
OCR_PSM = "3"

COMMAND_TIMEOUT = 60
DOCUMENT_TIMEOUT = 600

ocr_lock = asyncio.Lock()


# ==========================================
# HELPER FUNCTIONS
# ==========================================

def normalize_text(value):
    text = unicodedata.normalize("NFC", value)

    text = text.replace("\r\n", "\n")
    text = text.replace("\r", "\n")
    text = text.replace("\u00a0", " ")
    text = text.replace("\u200b", "")
    text = text.replace("\ufeff", "")

    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)

    return text.strip()


def run_command(command, timeout=COMMAND_TIMEOUT):
    environment = os.environ.copy()
    environment["OMP_THREAD_LIMIT"] = "2"
    environment["LC_ALL"] = "C"

    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env=environment
        )

    except subprocess.TimeoutExpired:
        raise HTTPException(
            status_code=504,
            detail="Document processing timed out"
        )

    if result.returncode != 0:
        raise HTTPException(
            status_code=422,
            detail="Unable to process PDF document"
        )

    return result.stdout


def get_pdf_pages(pdf_path):
    output = run_command([
        "pdfinfo",
        str(pdf_path)
    ])

    match = re.search(
        r"^Pages:\s+(\d+)",
        output,
        re.MULTILINE
    )

    if not match:
        raise HTTPException(
            status_code=422,
            detail="Unable to determine PDF page count"
        )

    page_count = int(match.group(1))

    if page_count < 1:
        raise HTTPException(
            status_code=422,
            detail="PDF contains no pages"
        )

    if page_count > MAX_PAGES:
        raise HTTPException(
            status_code=413,
            detail=f"PDF exceeds {MAX_PAGES} pages"
        )

    return page_count


# ==========================================
# PDF OCR PROCESSING
# ==========================================

def process_pdf(pdf_path, work_dir):
    started_at = time.monotonic()

    page_count = get_pdf_pages(pdf_path)

    pages = []
    document_parts = []
    failed_pages = []

    total_characters = 0
    total_words = 0

    for page_number in range(1, page_count + 1):

        remaining = DOCUMENT_TIMEOUT - (
            time.monotonic() - started_at
        )

        if remaining <= 0:
            raise HTTPException(
                status_code=504,
                detail="Document OCR exceeded time limit"
            )

        image_prefix = work_dir / f"page-{page_number:03d}"
        image_path = image_prefix.with_suffix(".png")

        # Convert one PDF page to PNG
        run_command([
            "pdftoppm",
            "-f", str(page_number),
            "-l", str(page_number),
            "-r", str(OCR_DPI),
            "-png",
            "-singlefile",
            str(pdf_path),
            str(image_prefix)
        ], timeout=min(COMMAND_TIMEOUT, remaining))

        try:
            remaining = DOCUMENT_TIMEOUT - (
                time.monotonic() - started_at
            )

            if remaining <= 0:
                raise HTTPException(
                    status_code=504,
                    detail="Document OCR exceeded time limit"
                )

            # Perform Vietnamese and English OCR
            raw_text = run_command([
                "tesseract",
                str(image_path),
                "stdout",
                "-l", OCR_LANGUAGE,
                "--psm", OCR_PSM
            ], timeout=min(COMMAND_TIMEOUT, remaining))

            text = normalize_text(raw_text)

        finally:
            image_path.unlink(missing_ok=True)

        characters = len(text)
        words = len(text.split())

        if not text:
            failed_pages.append(page_number)

        total_characters += characters
        total_words += words

        pages.append({
            "page_number": page_number,
            "text": text,
            "character_count": characters,
            "word_count": words,
            "status": "success" if text else "empty"
        })

        document_parts.append(
            f"[PDF PAGE {page_number}]\n\n{text}"
        )

    content_text = "\n\n".join(document_parts)

    if total_characters == 0:
        raise HTTPException(
            status_code=422,
            detail="OCR produced no usable text"
        )

    return {
        "success": True,
        "extraction_method": "tesseract_ocr",
        "language": "vi",
        "ocr_languages": OCR_LANGUAGE,
        "ocr_dpi": OCR_DPI,
        "total_pages": page_count,
        "processed_pages": len(pages),
        "successful_pages": page_count - len(failed_pages),
        "failed_pages": failed_pages,
        "total_characters": total_characters,
        "total_words": total_words,
        "content_text": content_text,
        "pages": pages,
        "verification_status": "pending",
        "quality_status": (
            "needs_review"
            if not failed_pages
            else "partial_extraction"
        ),
        "processing_time_seconds": round(
            time.monotonic() - started_at,
            2
        )
    }


# ==========================================
# HEALTH CHECK API
# ==========================================

@app.get("/health")
def health_check():
    tools = {
        "tesseract": shutil.which("tesseract") is not None,
        "pdfinfo": shutil.which("pdfinfo") is not None,
        "pdftoppm": shutil.which("pdftoppm") is not None
    }

    languages = []

    if tools["tesseract"]:
        output = run_command([
            "tesseract",
            "--list-langs"
        ])

        languages = [
            line.strip()
            for line in output.splitlines()
            if line.strip() in ["vie", "eng", "osd"]
        ]

    ready = (
        all(tools.values())
        and "vie" in languages
        and "eng" in languages
    )

    if not ready:
        raise HTTPException(
            status_code=503,
            detail="OCR dependencies are not ready"
        )

    return {
        "success": True,
        "status": "healthy",
        "service": "VKU Official PDF OCR Service",
        "version": "1.0.0",
        "tools": tools,
        "languages": languages,
        "max_file_size_mb": 20,
        "max_pages": MAX_PAGES,
        "ocr_dpi": OCR_DPI
    }


# ==========================================
# PDF OCR API
# ==========================================

@app.post("/ocr/pdf")
async def extract_pdf(file: UploadFile = File(...)):

    if ocr_lock.locked():
        await file.close()

        raise HTTPException(
            status_code=429,
            detail="OCR service is busy"
        )

    async with ocr_lock:
        try:
            filename = Path(
                file.filename or "document.pdf"
            ).name

            if not filename.lower().endswith(".pdf"):
                raise HTTPException(
                    status_code=415,
                    detail="Only PDF files are supported"
                )

            with tempfile.TemporaryDirectory(
                prefix="vku-ocr-"
            ) as temp_dir:

                work_dir = Path(temp_dir)
                pdf_path = work_dir / "document.pdf"

                file_size = 0
                file_hash = hashlib.sha256()

                with pdf_path.open("wb") as destination:

                    while True:
                        chunk = await file.read(1024 * 1024)

                        if not chunk:
                            break

                        file_size += len(chunk)

                        if file_size > MAX_FILE_SIZE:
                            raise HTTPException(
                                status_code=413,
                                detail="PDF exceeds 20 MB"
                            )

                        file_hash.update(chunk)
                        destination.write(chunk)

                if file_size == 0:
                    raise HTTPException(
                        status_code=400,
                        detail="Uploaded file is empty"
                    )

                with pdf_path.open("rb") as source:
                    signature = source.read(5)

                if signature != b"%PDF-":
                    raise HTTPException(
                        status_code=415,
                        detail="Invalid PDF file signature"
                    )

                result = await run_in_threadpool(
                    process_pdf,
                    pdf_path,
                    work_dir
                )

                result["filename"] = filename
                result["file_size_bytes"] = file_size
                result["file_hash"] = file_hash.hexdigest()

                result["content_hash"] = hashlib.sha256(
                    result["content_text"].encode("utf-8")
                ).hexdigest()

                return result

        finally:
            await file.close()
