param([string]$User = "owner")
$Base = "http://127.0.0.1:5173/api/v1"
$jar = Join-Path $env:TEMP "wp-probe-$User.txt"
Remove-Item $jar -ErrorAction SilentlyContinue
$csrf = (curl.exe -s -c $jar -b $jar "$Base/auth/web/csrf" | ConvertFrom-Json).csrf_token
$f = Join-Path $env:TEMP "wp-probe-body.json"
[IO.File]::WriteAllText($f, '{"username":"' + $User + '","password":"demo-password-123"}')
curl.exe -s -b $jar -c $jar -X POST "$Base/auth/web/login" -H "Content-Type: application/json" -H "X-CSRFToken: $csrf" -H "Origin: http://127.0.0.1:5173" --data-binary "@$f"
Write-Output ""
foreach ($p in @("/notifications?page_size=5", "/customers?page_size=3", "/public/products")) {
  Write-Output "--- $p"
  curl.exe -s -b $jar "$Base$p"
  Write-Output ""
}
