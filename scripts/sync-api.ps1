$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Backend = Join-Path $Root "backend"
$Frontend = Join-Path $Root "frontend"
$OutPath = Join-Path $Frontend "openapi.json"

Write-Host "[1/2] Exporting OpenAPI schema from FastAPI..." -ForegroundColor Cyan
Set-Location $Backend
& .\.venv\Scripts\python.exe -c "import json; from app.main import app; open(r'$OutPath', 'w', encoding='utf-8').write(json.dumps(app.openapi(), ensure_ascii=False, indent=2))"

Write-Host "[2/2] Generating TypeScript types in frontend/src/shared/api/schema.d.ts..." -ForegroundColor Cyan
Set-Location $Frontend
npm run gen:api

Write-Host "Done! OpenAPI types are up to date." -ForegroundColor Green
