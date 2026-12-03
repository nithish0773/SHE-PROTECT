$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $root
$sdk = "$env:LOCALAPPDATA\Android\Sdk"
$buildTools = "$sdk\build-tools\36.0.0"
$androidJar = "$sdk\platforms\android-34\android.jar"

$outDir = "$root\build"
$assetsDir = "$outDir\assets"
$wwwAssetsDir = "$assetsDir\www"
$compiledRes = "$outDir\compiled-res"
$genDir = "$outDir\gen"
$classesDir = "$outDir\classes"
$dexDir = "$outDir\dex"
$distDir = "$root\dist"

Remove-Item -Recurse -Force $outDir -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $wwwAssetsDir, $compiledRes, $genDir, $classesDir, $dexDir, $distDir | Out-Null

Write-Host "0. Syncing ProtectHer web assets into APK bundle..."
Copy-Item -Recurse -Force "$projectRoot\public\*" $wwwAssetsDir

Write-Host "1. Compiling Android resources with aapt2..."
& "$buildTools\aapt2.exe" compile --dir "$root\res" -o "$compiledRes\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "2. Linking resources & generating R.java..."
$baseApk = "$outDir\base.apk"
& "$buildTools\aapt2.exe" link -o $baseApk `
    -I $androidJar `
    --manifest "$root\AndroidManifest.xml" `
    --java $genDir `
    --min-sdk-version 24 `
    --target-sdk-version 34 `
    "$compiledRes\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "3. Compiling Java sources..."
$javaFiles = Get-ChildItem -Recurse -Path "$root\src", $genDir -Filter "*.java" | ForEach-Object { $_.FullName }
javac --release 11 -classpath $androidJar -d $classesDir @javaFiles
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

Write-Host "4. Converting bytecode to DEX with d8..."
$classFiles = Get-ChildItem -Recurse -Path $classesDir -Filter "*.class" | ForEach-Object { $_.FullName }
& "$buildTools\d8.bat" --release --lib $androidJar --output $dexDir @classFiles
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

Write-Host "5. Packaging classes.dex and ProtectHer web assets (POSIX forward slashes)..."
$unalignedApk = "$outDir\unaligned.apk"
Copy-Item $baseApk $unalignedApk -Force
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($unalignedApk, [System.IO.Compression.ZipArchiveMode]::Update)
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$dexDir\classes.dex", "classes.dex") | Out-Null
$wwwRootResolved = (Resolve-Path $wwwAssetsDir).Path
Get-ChildItem -Recurse -File $wwwAssetsDir | ForEach-Object {
    $rel = $_.FullName.Substring($wwwRootResolved.Length).TrimStart('\', '/').Replace('\', '/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, "assets/www/$rel") | Out-Null
}
$zip.Dispose()

Write-Host "6. Aligning APK with zipalign..."
$alignedApk = "$outDir\aligned.apk"
& "$buildTools\zipalign.exe" -f 4 $unalignedApk $alignedApk
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

Write-Host "7. Signing APK..."
$keystore = "$root\protecther-debug.keystore"
if (-not (Test-Path $keystore)) {
    keytool -genkeypair -v -keystore $keystore -alias protecther -keyalg RSA -keysize 2048 -validity 10000 -storepass protecther123 -keypass protecther123 -dname "CN=ProtectHer, OU=BCA, O=BGSFGC, L=Mysuru, ST=KA, C=IN" | Out-Null
}

$finalApk = "$distDir\ProtectHer-SheProtect.apk"
& "$buildTools\apksigner.bat" sign --ks $keystore --ks-key-alias protecther --ks-pass pass:protecther123 --key-pass pass:protecther123 --out $finalApk $alignedApk
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

Write-Host "SUCCESS: Built signed APK at $finalApk"
Get-Item $finalApk | Select-Object FullName, Length
