# Live checks for counter customer creation, guest sales and bill notices, through the Vite proxy.
# Usage: powershell -File scripts/.verify-customers.ps1
$Base = "http://127.0.0.1:5173/api/v1"
$jar = Join-Path $env:TEMP "wp-verify.txt"
$body = Join-Path $env:TEMP "wp-verify.json"
Remove-Item $jar -ErrorAction SilentlyContinue
$script:csrf = (curl.exe -s -c $jar -b $jar "$Base/auth/web/csrf" | ConvertFrom-Json).csrf_token

function Post([string]$path, [string]$json, [string]$key) {
  $a = @("-s", "-b", $jar, "-c", $jar, "-X", "POST", "$Base$path", "-H", "Content-Type: application/json",
    "-H", "X-CSRFToken: $script:csrf", "-H", "Origin: http://127.0.0.1:5173")
  if ($key) { $a += @("-H", "Idempotency-Key: $key") }
  [IO.File]::WriteAllText($body, $json)
  $a += @("--data-binary", "@$body")
  (curl.exe @a) -join ""
}
function Get([string]$path) { (curl.exe -s -b $jar "$Base$path") -join "" }
function Login([string]$user) {
  [void](Post "/auth/web/login" ('{"username":"' + $user + '","password":"demo-password-123"}') $null)
  $script:csrf = (curl.exe -s -c $jar -b $jar "$Base/auth/web/csrf" | ConvertFrom-Json).csrf_token
}
function Uuid { [guid]::NewGuid().ToString() }

Login "cashier"

Write-Output "=== 1. name-only customer, sent twice with the same operation id"
$op = Uuid
$a = Post "/customers" ('{"operation_id":"' + $op + '","display_name":"Kiro Test Person"}') $op | ConvertFrom-Json
$b = Post "/customers" ('{"operation_id":"' + $op + '","display_name":"Kiro Test Person"}') $op | ConvertFrom-Json
Write-Output "  one customer only: $($a.id -eq $b.id); phones=$($a.contacts.Count); credit=$($a.credit_limit)"

Write-Output "=== 2. same name again is a SEPARATE customer (never merged)"
$dup = Post "/customers" '{"display_name":"Kiro Test Person","phones":["0300-1234567"]}' $null | ConvertFrom-Json
Write-Output "  different id: $($dup.id -ne $a.id)"

Write-Output "=== 3. cashier cannot set a credit limit"
Write-Output "  $(Post "/customers" '{"display_name":"Kiro Credit","credit_limit":"500"}' $null)"

Write-Output "=== 4. search by name and by phone digits"
Write-Output "  by name:  $((Get "/customers?q=Kiro&page_size=3" | ConvertFrom-Json).count) found"
Write-Output "  by phone: $((Get "/customers?q=1234567&page_size=3" | ConvertFrom-Json).results.display_name -join ', ')"

Write-Output "=== 5. guest sale: refill paid in full"
$shift = (Get "/cash-shifts/tills" | ConvertFrom-Json).results | Where-Object { $_.open_shift.mine }
$shiftId = $shift.open_shift.id
if (-not $shiftId) {
  $till = (Get "/cash-shifts/tills" | ConvertFrom-Json).results | Where-Object { -not $_.open_shift } | Select-Object -First 1
  $shiftId = (Post "/cash-shifts/open" ('{"cash_account_id":"' + $till.id + '","opening_float":"0"}') $null | ConvertFrom-Json).id
}
Write-Output "  shift: $shiftId"
$refill = (Get "/public/products" | ConvertFrom-Json) | Where-Object { $_.sale_mode -eq "REFILL" }
$bottle = (Get "/public/products" | ConvertFrom-Json) | Where-Object { $_.sale_mode -eq "RETURNABLE_BOTTLE" }
$op = Uuid
$guest = Post "/sales/complete" ('{"operation_id":"' + $op + '","customer_id":null,"cash_shift_id":"' + $shiftId +
  '","lines":[{"product_id":"' + $refill.id + '","quantity":"1"}],"bottle_returns":[],' +
  '"payment":{"method":"CASH","apply_amount":"80.00","tendered_amount":"100.00","currency":"PKR"}}') $op | ConvertFrom-Json
Write-Output "  guest=$($guest.guest) summary=$($null -eq $guest.account_summary) change=$($guest.change_due.amount) bill=$($guest.invoice.document_number)"

Write-Output "=== 6. guest sale refused for our own bottle"
$op = Uuid
Write-Output "  $(Post "/sales/complete" ('{"operation_id":"' + $op + '","customer_id":null,"cash_shift_id":"' + $shiftId +
  '","lines":[{"product_id":"' + $bottle.id + '","quantity":"1"}],"bottle_returns":[],' +
  '"payment":{"method":"CASH","apply_amount":"600.00","tendered_amount":"600.00","currency":"PKR"}}') $op)"

Write-Output "=== 7. sale to the customer just created"
$op = Uuid
$sale = Post "/sales/complete" ('{"operation_id":"' + $op + '","customer_id":"' + $a.id + '","cash_shift_id":"' + $shiftId +
  '","lines":[{"product_id":"' + $refill.id + '","quantity":"1"}],"bottle_returns":[],' +
  '"payment":{"method":"CASH","apply_amount":"80.00","tendered_amount":"80.00","currency":"PKR"}}') $op | ConvertFrom-Json
Write-Output "  bill=$($sale.invoice.document_number) paid=$($sale.invoice.paid.amount) left=$($sale.invoice.outstanding.amount)"

Write-Output "=== 8. bill notices"
$paidBill = (Get "/invoices?status=PAID&page_size=1" | ConvertFrom-Json).results | Select-Object -First 1
Write-Output "  paid bill $($paidBill.document_number) of $($paidBill.customer_name), can_message=$($paidBill.can_message)"
$op = Uuid
Write-Output "  PAID notice:        $(Post "/invoices/$($paidBill.id)/notices" ('{"operation_id":"' + $op + '","kind":"PAID"}') $op)"
Write-Output "  same id again:      $(Post "/invoices/$($paidBill.id)/notices" ('{"operation_id":"' + $op + '","kind":"PAID"}') $op)"
$op = Uuid
Write-Output "  wrong kind:         $(Post "/invoices/$($paidBill.id)/notices" ('{"operation_id":"' + $op + '","kind":"UNPAID"}') $op)"
$guestBill = (Get "/invoices?q=$($guest.invoice.document_number)" | ConvertFrom-Json).results | Select-Object -First 1
Write-Output "  guest bill can_message=$($guestBill.can_message)"
$op = Uuid
Write-Output "  guest notice:       $(Post "/invoices/$($guestBill.id)/notices" ('{"operation_id":"' + $op + '","kind":"PAID"}') $op)"

Write-Output "=== 9. rider is refused by the server, not just by a hidden button"
Login "rider"
Write-Output "  create customer: $(Post "/customers" '{"display_name":"Rider Try"}' $null)"
$op = Uuid
Write-Output "  bill notice:     $(Post "/invoices/$($paidBill.id)/notices" ('{"operation_id":"' + $op + '","kind":"PAID"}') $op)"

Write-Output "=== 10. messages queued for the notices"
Login "owner"
$msgs = (Get "/notifications?page_size=5" | ConvertFrom-Json).results
foreach ($m in $msgs) { Write-Output "  $($m.purpose) to $($m.customer_name) via $($m.channel): $($m.state)" }
