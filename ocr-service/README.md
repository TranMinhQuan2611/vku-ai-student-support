# VKU Official PDF OCR Service

A Vietnamese PDF OCR microservice for the
VKU AI Student Support Agent project.

## Technologies

- Python 3.12
- FastAPI
- Tesseract OCR
- Poppler
- Docker

## API Endpoints

GET /health

Check OCR service availability.

POST /ocr/pdf

Upload a PDF document and extract its text
using Vietnamese and English OCR.

## Processing Features

- Maximum PDF size: 20 MB
- Maximum document length: 50 pages
- OCR languages: Vietnamese and English
- Page-level text extraction
- SHA-256 document hashing
- Temporary file cleanup
- OCR timeout handling

## Validation

Test document:
Official VKU Training Regulations PDF.

Results:
- Total pages: 20
- Processed pages: 20
- Failed pages: 0
- Total characters: 39,898
- Processing time: approximately 99 seconds

## Important Notes

OCR output requires human verification.

The service must not be exposed directly
to the public Internet without additional
security controls.

The service is designed to be accessed
internally by n8n through Docker networking.
