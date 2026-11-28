param(
    [string]$FontFamily = "BIZ UDGothic",
    [int]$CellSize = 32,
    [string]$OutDir = ""
)

$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Drawing

if ([string]::IsNullOrWhiteSpace($OutDir)) {
    $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
    $rootDir = Split-Path -Parent $scriptDir
    $OutDir = Join-Path $rootDir "resource_packs\wt_addon\font"
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

# GDI+ (System.Drawing) は TrueType (.ttf) のみ描画可能なため、JIS準拠の TrueType 日本語フォントを優先選択する
$installed = (New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name }
$candidates = @($FontFamily, "BIZ UDGothic", "BIZ UDPGothic", "Meiryo UI", "Yu Gothic UI", "MS Gothic")
$selectedFontName = $null

function Test-FontDrawsKanji([string]$name) {
    $testBmp = New-Object System.Drawing.Bitmap(32, 32, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $tg = [System.Drawing.Graphics]::FromImage($testBmp)
    $tg.Clear([System.Drawing.Color]::Transparent)
    $tf = New-Object System.Drawing.Font($name, 22.0, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
    $tb = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $tg.DrawString([char]0x76F4, $tf, $tb, 2, 2) # 「直」で描画検証
    $nonZero = 0
    for ($y = 0; $y -lt 32; $y++) {
        for ($x = 0; $x -lt 32; $x++) {
            if ($testBmp.GetPixel($x, $y).A -gt 20) { $nonZero++ }
        }
    }
    $tb.Dispose(); $tf.Dispose(); $tg.Dispose(); $testBmp.Dispose()
    return ($nonZero -gt 10)
}

foreach ($c in $candidates) {
    if (($installed -contains $c) -and (Test-FontDrawsKanji $c)) {
        $selectedFontName = $c
        break
    }
}
if (-not $selectedFontName) {
    throw "描画可能な TrueType 日本語フォントが見つかりませんでした。"
}

Write-Host "[font] 使用フォント: $selectedFontName (CellSize=${CellSize}px)"

# 対象ページ: U+30xx (仮名・句読点), U+4Exx..U+9Fxx (CJK漢字全域), U+FFxx (全角記号・半角カナ)
$pages = New-Object System.Collections.Generic.List[int]
$pages.Add(0x30)
for ($p = 0x4E; $p -le 0x9F; $p++) {
    $pages.Add($p)
}
$pages.Add(0xFF)

$sheetSize = $CellSize * 16
$fontSizePx = [float]($CellSize * 0.78)
$font = New-Object System.Drawing.Font($selectedFontName, $fontSizePx, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
$sf = New-Object System.Drawing.StringFormat([System.Drawing.StringFormat]::GenericTypographic)
$sf.Alignment = [System.Drawing.StringAlignment]::Center
$sf.LineAlignment = [System.Drawing.StringAlignment]::Center
$sf.FormatFlags = $sf.FormatFlags -bor [System.Drawing.StringFormatFlags]::NoWrap -bor [System.Drawing.StringFormatFlags]::NoClip

$count = 0
foreach ($page in $pages) {
    $bmp = New-Object System.Drawing.Bitmap($sheetSize, $sheetSize, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

    for ($row = 0; $row -lt 16; $row++) {
        for ($col = 0; $col -lt 16; $col++) {
            $cp = ($page -shl 8) -bor ($row -shl 4) -bor $col
            if ($cp -eq 0x3000 -or $cp -eq 0xFFFE -or $cp -eq 0xFFFF) {
                continue
            }
            $ch = [char]$cp
            $rect = New-Object System.Drawing.RectangleF(
                [float]($col * $CellSize),
                [float]($row * $CellSize + ($CellSize * 0.04)),
                [float]$CellSize,
                [float]$CellSize
            )
            $g.DrawString($ch.ToString(), $font, $brush, $rect, $sf)
        }
    }

    $hex = $page.ToString("X2")
    $outPath = Join-Path $OutDir "glyph_${hex}.png"
    $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)

    $g.Dispose()
    $bmp.Dispose()
    $count++
}

$sf.Dispose()
$brush.Dispose()
$font.Dispose()

Write-Host "[font] ${count} 枚の日本語グリフシートを生成しました -> $OutDir"
