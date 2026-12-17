param([ValidatePattern('^wg-catalogo-validacion(?:-[A-Za-z0-9_-]+)?$')][string]$SnapshotName = 'wg-catalogo-validacion')
$ErrorActionPreference = 'Stop'
$repoCatalogo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$targetCatalogo = Join-Path $repoCatalogo ('.tmp/' + $SnapshotName)
if (Test-Path -LiteralPath $targetCatalogo) { throw 'Destino existente: conservarlo y elegir otra copia de trabajo. No se sobrescribe ni elimina.' }
$buildCatalogo = Join-Path $targetCatalogo 'build'
New-Item -ItemType Directory -Path $targetCatalogo | Out-Null
$baseCatalogo = (& git -C $repoCatalogo rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw 'No se pudo identificar la base Git' }
$zipCatalogo = Join-Path $targetCatalogo 'base.zip'
& git -C $repoCatalogo archive --format=zip --output=$zipCatalogo $baseCatalogo
if ($LASTEXITCODE -ne 0) { throw 'Exportacion Git fallida' }
Expand-Archive -LiteralPath $zipCatalogo -DestinationPath $buildCatalogo
$overlayCatalogo = @(
  'src/erp/erp-write-policy.ts', 'src/erp/erp.config.ts', 'src/erp/erp.config.spec.ts', 'src/erp/erp.module.ts',
  'src/erp/wg/wg-api.client.ts', 'src/erp/wg/wg-http.spec.ts', 'src/erp/wg/wg-catalogo.service.ts',
  'src/erp/wg/wg-catalogo.mapper.ts', 'src/erp/wg/wg-catalogo.spec.ts',
  'src/stk-item/stk-item.controller.ts', 'src/stk-item/stk-item.module.ts', 'src/stk-item/stk-item.wg-http.spec.ts',
  'docs/catalogo-wg-prueba.md', 'docs/validacion-real-catalogo-wg.md'
)
foreach ($fileCatalogo in $overlayCatalogo) {
  $destinationCatalogo = Join-Path $buildCatalogo $fileCatalogo
  New-Item -ItemType Directory -Force -Path (Split-Path $destinationCatalogo) | Out-Null
  Copy-Item -LiteralPath (Join-Path $repoCatalogo $fileCatalogo) -Destination $destinationCatalogo
}
$toolsCatalogo = Join-Path $buildCatalogo 'scripts/wg-catalogo-prueba'
New-Item -ItemType Directory -Force -Path $toolsCatalogo | Out-Null
foreach ($toolCatalogo in @('safety.cjs', 'serve.cjs', 'verify.cjs', 'safety.test.cjs', 'prepare.ps1', 'instance.env.example', 'confirmacion.example.json')) {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot $toolCatalogo) -Destination (Join-Path $toolsCatalogo $toolCatalogo)
}
foreach ($forbiddenCatalogo in @('.env', 'src/erp/wg/wg-d2-contracts.ts', 'src/erp/proyeccion', 'migrations/20261210_create_pedido_wg_proyeccion.sql')) {
  if (Test-Path -LiteralPath (Join-Path $buildCatalogo $forbiddenCatalogo)) { throw 'La base/overlay incluye configuracion privada o D2: revisar y detener' }
}
@('.git', '.env*', 'node_modules', 'dist', '.tmp', '*.pem', '*.key', 'ca-local.crt') |
  Set-Content -LiteralPath (Join-Path $buildCatalogo '.dockerignore') -Encoding ASCII
$filesCatalogo = Get-ChildItem -LiteralPath $buildCatalogo -Recurse -File | Sort-Object FullName | ForEach-Object {
  @{ path = $_.FullName.Substring($buildCatalogo.Length + 1).Replace('\', '/'); sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash }
}
@{ source = 'HEAD_MAS_OVERLAY_CATALOGO_Y_HERRAMIENTAS'; baseCommit = $baseCatalogo; files = @($filesCatalogo) } |
  ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $buildCatalogo 'catalogo-snapshot.json') -Encoding UTF8
Write-Output ('Contexto limpio preparado: ' + $buildCatalogo)
Write-Output 'No se construyo imagen, arranco instancia ni consulto MySQL/WG.'
