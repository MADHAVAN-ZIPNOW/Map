# Downloads Noto Sans (Latin), Noto Sans Tamil and Noto Sans Devanagari (SIL Open Font License) for Martin.
# Martin builds glyph PBFs from these. Font stack names used by the style: "Noto Sans Regular", "Noto Sans Bold".
$ErrorActionPreference = 'Stop'
$dir = Join-Path (Resolve-Path "$PSScriptRoot/../..") 'data/fonts'
New-Item -ItemType Directory -Force $dir | Out-Null
$base = 'https://github.com/notofonts/notofonts.github.io/raw/main/fonts'
$files = @(
  @{ u = "$base/NotoSans/hinted/ttf/NotoSans-Regular.ttf"; n = 'NotoSans-Regular.ttf' },
  @{ u = "$base/NotoSans/hinted/ttf/NotoSans-Bold.ttf"; n = 'NotoSans-Bold.ttf' },
  @{ u = "$base/NotoSansTamil/hinted/ttf/NotoSansTamil-Regular.ttf"; n = 'NotoSansTamil-Regular.ttf' },
  @{ u = "$base/NotoSansDevanagari/hinted/ttf/NotoSansDevanagari-Regular.ttf"; n = 'NotoSansDevanagari-Regular.ttf' }
)
foreach ($f in $files) {
  $out = Join-Path $dir $f.n
  if (Test-Path $out) { continue }
  try { Invoke-WebRequest -Uri $f.u -OutFile $out; Write-Host "font: $($f.n)" }
  catch { Write-Warning "could not fetch $($f.n) - put any Noto Sans .ttf in data/fonts manually ($($_.Exception.Message))" }
}
