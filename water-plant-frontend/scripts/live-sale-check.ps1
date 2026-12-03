# Live check of the sale command against a running backend through the Vite proxy.
# Usage: pwsh scripts/live-sale-check.ps1 -ShiftId <id> -CustomerId <id> -ProductId <id>
param(
  [Parameter(Mandatory)] [string]$ShiftId,
  [Parameter(Mandatory)] [string]$CustomerId,
  [Parameter(Mandatory)] [string]$ProductId,
  [string]$Base = "http://127.0.0.1:5173/api/v1"
)
$jar = Join-Path $env:TEMP "wp-live-jar.txt"
Remove-Item $jar -ErrorAction SilentlyContinue
$csrf = (curl.exe -s -c $jar -b $jar "$Base/auth/web/csrf" | ConvertFrom-Json).csrf_token
$login = '{"username":"cashier","password":"demo-password-123"}'
$f = Join-Path $env:TEMP "wp-live-body.json"

function Send($method, $path, $json, $key) {
  $a = @("-s", "-w", "`nHTTP %{http_code}", "-b", $jar, "-c", $jar, "-X", $method, "$Base$path",
    "-H", "Content-Type: application/json", "-H", "X-CSRFToken: $csrf", "-H", "Origin: http://127.0.0.1:5173")
  if ($key) { $a += @("-H", "Idempotency-Key: $key") }
  if ($json) { [IO.File]::WriteAllText($f, $json); $a += @("--data-binary", "@$f") }
  (curl.exe @a) -join "`n"
}

[void](Send POST "/auth/web/login" $login $null)
$csrf = (curl.exe -s -c $jar -b $jar "$Base/auth/web/csrf" | ConvertFrom-Json).csrf_token

$op = [guid]::NewGuid().ToString()
$body = '{"operation_id":"' + $op + '","customer_id":"' + $CustomerId + '","cash_shift_id":"' + $ShiftId +
  '","lines":[{"product_id":"' + $ProductId + '","quantity":"3","accepted_price_version":1}],"bottle_returns":[],' +
  '"payment":{"method":"CASH","tendered_amount":"500.00","apply_amount":"240.00","currency":"PKR"}}'

Write-Output "--- 1. first submit"
Send POST "/sales/complete" $body $op
Write-Output "--- 2. identical replay (same id, same payload)"
Send POST "/sales/complete" $body $op
Write-Output "--- 3. same id, different payload"
Send POST "/sales/complete" ($body -replace '"quantity":"3"', '"quantity":"4"') $op
Write-Output "--- 4. open shift again"
Send POST "/cash-shifts/open" '{"cash_account_id":"8388340f-281b-4c59-999d-fc81fad0bcc4","opening_float":"0.00"}' $null
