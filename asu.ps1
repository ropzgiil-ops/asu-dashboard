param([switch]$Once)

# ASU (Moodle) poller for the local homework notifier.
# Windows PowerShell 5.1 compatible. This file MUST be UTF-8 with BOM.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root = $PSScriptRoot
if (-not $Root) { $Root = Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not $Root) { $Root = (Get-Location).Path }

. (Join-Path $Root 'lib.ps1')
$lkScript = Join-Path $Root 'lk.ps1'
if (Test-Path -LiteralPath $lkScript) { . $lkScript }

# ---------------------------------------------------------------------------
# Local fallbacks (used only if lib.ps1 does not provide the helpers).
# ---------------------------------------------------------------------------
if (-not (Get-Command Read-JsonFile -ErrorAction SilentlyContinue)) {
    function Read-JsonFile {
        param([Parameter(Mandatory = $true)][string]$Path, $Default)
        if (-not (Test-Path -LiteralPath $Path)) { return $Default }
        try {
            $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8
            if ([string]::IsNullOrWhiteSpace($raw)) { return $Default }
            return ($raw | ConvertFrom-Json)
        } catch { return $Default }
    }
}

if (-not (Get-Command Write-JsonFileAtomic -ErrorAction SilentlyContinue)) {
    function Write-JsonFileAtomic {
        param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)]$Value)
        $dir = Split-Path -Parent $Path
        if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
        $tmp = "$Path.tmp"
        $json = $Value | ConvertTo-Json -Depth 14
        [IO.File]::WriteAllText($tmp, $json, (New-Object Text.UTF8Encoding($false)))
        if (Test-Path -LiteralPath $Path) { Remove-Item -LiteralPath $Path -Force }
        Move-Item -LiteralPath $tmp -Destination $Path -Force
    }
}

if (-not (Get-Command Get-FieldValue -ErrorAction SilentlyContinue)) {
    function Get-FieldValue {
        param($Object, [Parameter(Mandatory = $true)][string]$Name)
        if ($null -eq $Object) { return $null }
        if ($Object -is [System.Collections.IDictionary]) {
            if ($Object.Contains($Name)) { return $Object[$Name] }
            return $null
        }
        $property = $Object.PSObject.Properties[$Name]
        if ($property) { return $property.Value }
        return $null
    }
}

# ---------------------------------------------------------------------------
# Configuration and constants.
# ---------------------------------------------------------------------------
$dataDir = Join-Path $Root 'data'
$accountPath = Join-Path $dataDir 'asu_account.json'
$settingsPath = Join-Path $dataDir 'settings.json'
$outputPath = Join-Path $dataDir 'asu.json'
if ($env:ASU_OUTPUT) { $outputPath = $env:ASU_OUTPUT }

$Base = 'https://portal.edu.asu.ru'
$LoginUrl = "$Base/login/index.php"
$MyUrl = "$Base/my/"
$UserAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
$RequestTimeout = 45
$RequestHeaders = @{
    'User-Agent'      = $UserAgent
    'Accept-Language' = 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7'
}

$KnownCourseNames = @(
    'Политика и управление',
    'Проектн. менеджмент',
    'Д.К.Б_1',
    'ДелО',
    'ОРГ',
    'Математика_вЭиУ',
    'English Course',
    'Физическая культура и спорт',
    'Элективная дисциплина'
)

# Asia/Krasnoyarsk is UTC+7 with no DST. Windows does not know the IANA id,
# so fall back to a fixed-offset custom zone.
function Get-KrasnoyarskTimeZone {
    try {
        $zone = [TimeZoneInfo]::FindSystemTimeZoneById('Asia/Krasnoyarsk')
        if ($null -ne $zone) { return $zone }
    } catch { }
    return [TimeZoneInfo]::CreateCustomTimeZone(
        'Asia/Krasnoyarsk',
        [TimeSpan]::FromHours(7),
        'Krasnoyarsk Standard Time',
        'Krasnoyarsk Standard Time'
    )
}
$KrasnoyarskZone = Get-KrasnoyarskTimeZone

# ---------------------------------------------------------------------------
# Small helpers.
# ---------------------------------------------------------------------------
function ConvertTo-AsuBool {
    param($Value)
    if ($null -eq $Value) { return $false }
    if ($Value -is [bool]) { return [bool]$Value }
    if ($Value -is [string]) {
        $text = ([string]$Value).Trim().ToLowerInvariant()
        if ($text -in @('', '0', 'false', 'no', 'off', 'null')) { return $false }
        return $true
    }
    try { return ([long]$Value -ne 0) } catch { return $true }
}

function Protect-ErrorText {
    param([string]$Text, [string]$Password)
    if (-not $Text) { return '' }
    if ($Password) { $Text = $Text.Replace($Password, '***') }
    return $Text
}

function Get-AsuPollSeconds {
    $settings = Read-JsonFile $settingsPath $null
    $raw = Get-FieldValue $settings 'asuPollSeconds'
    $seconds = 18000
    if ($raw) {
        try { $seconds = [int]$raw } catch { $seconds = 18000 }
    }
    if ($seconds -lt 30) { $seconds = 30 }
    return $seconds
}

function ConvertTo-EpochKrasnoyarsk {
    param([int]$Year, [int]$Month, [int]$Day, [int]$Hour, [int]$Minute)
    try {
        if ($Year -lt 2000 -or $Year -gt 2100) { return [long]0 }
        if ($Month -lt 1 -or $Month -gt 12 -or $Day -lt 1 -or $Day -gt 31) { return [long]0 }
        $wall = [DateTime]::new($Year, $Month, $Day, $Hour, $Minute, 0, [DateTimeKind]::Unspecified)
        $utc = [TimeZoneInfo]::ConvertTimeToUtc($wall, $KrasnoyarskZone)
        $offset = [DateTimeOffset]::new($utc, [TimeSpan]::Zero)
        return [long]$offset.ToUnixTimeSeconds()
    } catch { return [long]0 }
}

function Convert-RussianDueToEpoch {
    param([string]$Text)

    $result = [ordered]@{ epoch = [long]0; text = '' }
    if ([string]::IsNullOrWhiteSpace($Text)) { return $result }

    $months = @{
        'января' = 1; 'февраля' = 2; 'марта' = 3; 'апреля' = 4
        'мая' = 5; 'июня' = 6; 'июля' = 7; 'августа' = 8
        'сентября' = 9; 'октября' = 10; 'ноября' = 11; 'декабря' = 12
    }
    $monthNames = ($months.Keys | Sort-Object | ForEach-Object { [regex]::Escape($_) }) -join '|'
    $weekdays = 'понедельник|вторник|среда|четверг|пятница|суббота|воскресенье'

    $pattern = '(?is)(?:Срок\s+сдачи\s*:\s*)?((?:' + $weekdays + ')?\s*,?\s*(\d{1,2})\s+(' + $monthNames + ')\s+(\d{4})(?:\s*,\s*(\d{1,2})\s*:\s*(\d{2}))?)'
    $match = [regex]::Match($Text, $pattern)

    if ($match.Success) {
        $day = [int]$match.Groups[2].Value
        $monthName = $match.Groups[3].Value.ToLowerInvariant()
        $month = 0
        if ($months.ContainsKey($monthName)) { $month = [int]$months[$monthName] }
        $year = [int]$match.Groups[4].Value
        $hour = 23
        $minute = 59
        if ($match.Groups[5].Success) { $hour = [int]$match.Groups[5].Value }
        if ($match.Groups[6].Success) { $minute = [int]$match.Groups[6].Value }
        if ($hour -gt 23) { $hour = 23 }
        if ($minute -gt 59) { $minute = 59 }
        $result.epoch = ConvertTo-EpochKrasnoyarsk $year $month $day $hour $minute
        $result.text = $match.Groups[1].Value.Trim()
        return $result
    }

    $numeric = [regex]::Match($Text, '(?i)(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})(?:\s*,\s*(\d{1,2})\s*:\s*(\d{2}))?')
    if ($numeric.Success) {
        $day = [int]$numeric.Groups[1].Value
        $month = [int]$numeric.Groups[2].Value
        $year = [int]$numeric.Groups[3].Value
        $hour = 23
        $minute = 59
        if ($numeric.Groups[4].Success) { $hour = [int]$numeric.Groups[4].Value }
        if ($numeric.Groups[5].Success) { $minute = [int]$numeric.Groups[5].Value }
        if ($hour -gt 23) { $hour = 23 }
        if ($minute -gt 59) { $minute = 59 }
        $result.epoch = ConvertTo-EpochKrasnoyarsk $year $month $day $hour $minute
        $result.text = $numeric.Value.Trim()
    }
    return $result
}

function Convert-HtmlToTextLines {
    param([string]$Html)
    if (-not $Html) { return @() }

    $text = [string]$Html
    $text = [regex]::Replace($text, '(?is)<script[^>]*>.*?</script>', ' ')
    $text = [regex]::Replace($text, '(?is)<style[^>]*>.*?</style>', ' ')
    $text = [regex]::Replace($text, '(?i)<br\s*/?>|</(?:tr|dt|dd|div|p|li|h[1-6]|table|th|td|section)>', "`n")
    $text = [regex]::Replace($text, '<[^>]+>', ' ')
    $text = [Net.WebUtility]::HtmlDecode($text)
    $text = $text -replace "`r", ''

    $out = New-Object 'System.Collections.Generic.List[string]'
    foreach ($line in ($text -split "`n")) {
        $clean = [regex]::Replace([string]$line, '\s+', ' ').Trim()
        if ($clean) { [void]$out.Add($clean) }
    }
    return $out.ToArray()
}

function Get-AsuTableRows {
    param([string]$Html)
    $rows = New-Object 'System.Collections.Generic.List[object]'
    if (-not $Html) { return $rows.ToArray() }

    foreach ($tr in [regex]::Matches([string]$Html, '(?is)<tr[^>]*>(.*?)</tr>')) {
        $cells = New-Object 'System.Collections.Generic.List[string]'
        foreach ($td in [regex]::Matches($tr.Groups[1].Value, '(?is)<t[dh][^>]*>(.*?)</t[dh]>')) {
            $cellText = [regex]::Replace($td.Groups[1].Value, '<[^>]+>', ' ')
            $cellText = [Net.WebUtility]::HtmlDecode($cellText)
            $cellText = [regex]::Replace($cellText, '\s+', ' ').Trim()
            [void]$cells.Add($cellText)
        }
        if ($cells.Count -gt 0) { [void]$rows.Add($cells.ToArray()) }
    }
    return $rows.ToArray()
}

# Read a value ONLY from the table cell that follows a known label. This keeps
# status/grade detection out of footers, navigation and JavaScript.
function Get-LabeledCellValue {
    param([object[]]$Rows, [Parameter(Mandatory = $true)][string]$Label)

    foreach ($row in @($Rows)) {
        for ($i = 0; $i -lt $row.Count; $i++) {
            $cell = [string]$row[$i]
            if ($cell -notmatch ([regex]::Escape($Label))) { continue }

            if ($i + 1 -lt $row.Count) {
                $value = [string]$row[$i + 1]
                if ($value -and $value -notmatch '(?i)Состояние ответа|Состояние оценивания|Оставшееся время|Оценка') {
                    return $value
                }
            }
            $inline = [regex]::Match($cell, '(?i)' + [regex]::Escape($Label) + '\s*[:–-]?\s*(.+?)\s*$')
            if ($inline.Success) { return $inline.Groups[1].Value.Trim() }
        }
    }
    return ''
}

# Attendance tables use class names (datecol/desccol/statuscol) and sometimes
# colspan="3" spanning cells, so they need a dedicated parser.
function Get-AsuAttendanceRows {
    param([string]$Html)

    $rows = New-Object 'System.Collections.Generic.List[object]'
    if (-not $Html) { return $rows.ToArray() }

    foreach ($tr in [regex]::Matches([string]$Html, '(?is)<tr[^>]*>(.*?)</tr>')) {
        $record = [ordered]@{ date = ''; description = ''; status = ''; isHeader = $false }
        foreach ($td in [regex]::Matches($tr.Groups[1].Value, '(?is)<t[dh]\b([^>]*)>(.*?)</t[dh]>')) {
            $attrs = [string]$td.Groups[1].Value
            $cellText = [regex]::Replace($td.Groups[2].Value, '<[^>]+>', ' ')
            $cellText = [Net.WebUtility]::HtmlDecode($cellText)
            $cellText = [regex]::Replace($cellText, '\s+', ' ').Trim()

            if ($cellText -match '(?i)Дата' -and $cellText -match '(?i)Статус') { $record.isHeader = $true }

            $colspan = 1
            $colspanMatch = [regex]::Match($attrs, '(?i)colspan\s*=\s*[\x22\x27]?(\d+)')
            if ($colspanMatch.Success) { $colspan = [int]$colspanMatch.Groups[1].Value }

            if ($attrs -match '(?i)datecol') { $record.date = $cellText }
            elseif ($attrs -match '(?i)desccol') { $record.description = $cellText }
            elseif ($attrs -match '(?i)statuscol' -and $colspan -eq 1) { $record.status = $cellText }
        }
        if ($record.date -or $record.description) { [void]$rows.Add($record) }
    }
    return $rows.ToArray()
}

function Get-NotificationKind {
    param([string]$Subject)
    if ($Subject -match '(?i)^\s*(?:срок сдачи|просрочено)') { return 'deadline' }
    if ($Subject -match '(?i)задани') { return 'homework' }
    return 'news'
}

function Get-MyCourseNames {
    param([string]$Html)
    $names = New-Object 'System.Collections.Generic.List[string]'
    if (-not $Html) { return $names.ToArray() }

    $pattern = '(?is)<a\b[^>]*href\s*=\s*[\x22\x27][^\x22\x27]*course/view\.php\?id=\d+[^\x22\x27]*[\x22\x27][^>]*>(.*?)</a>'
    foreach ($link in [regex]::Matches([string]$Html, $pattern)) {
        $label = [Net.WebUtility]::HtmlDecode([regex]::Replace($link.Groups[1].Value, '<[^>]+>', ' '))
        $label = [regex]::Replace($label, '\s+', ' ').Trim()
        if ($label -and -not $names.Contains($label)) { [void]$names.Add($label) }
    }
    return $names.ToArray()
}

# ---------------------------------------------------------------------------
# Credentials and session.
# ---------------------------------------------------------------------------
function Get-AsuCredential {
    param([Parameter(Mandatory = $true)][string]$Path)

    # Cloud runs supply credentials as GitHub Actions secrets. No DPAPI there.
    if ($env:ASU_LOGIN -and $env:ASU_PASSWORD) {
        return [pscustomobject]@{ Username = [string]$env:ASU_LOGIN; Password = [string]$env:ASU_PASSWORD }
    }

    $account = Read-JsonFile $Path $null
    if ($null -eq $account) { throw 'ASU_ACCOUNT_MISSING' }

    $username = [string](Get-FieldValue $account 'username')
    $encrypted = Get-FieldValue $account 'passwordEncrypted'
    if (-not $username -or -not $encrypted) { throw 'ASU_ACCOUNT_INVALID' }

    $secure = ConvertTo-SecureString ([string]$encrypted)
    $bstr = [IntPtr]::Zero
    $password = ''
    try {
        $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
        $password = [Runtime.InteropServices.Marshal]::PtrToStringUni($bstr)
    } finally {
        if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    }

    return [pscustomobject]@{ Username = $username; Password = $password }
}

function Open-AsuSession {
    param([Parameter(Mandatory = $true)]$Credential)

    $session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
    $session.UserAgent = $UserAgent

    $loginPage = Invoke-WebRequest -Uri $LoginUrl -Method Get -WebSession $session -UseBasicParsing -TimeoutSec $RequestTimeout -Headers $RequestHeaders
    $loginHtml = [string]$loginPage.Content

    $tokenMatch = [regex]::Match($loginHtml, '(?is)name\s*=\s*[\x22\x27]logintoken[\x22\x27]\s+value\s*=\s*[\x22\x27]([^\x22\x27]+)[\x22\x27]')
    if (-not $tokenMatch.Success) {
        $tokenMatch = [regex]::Match($loginHtml, '(?is)value\s*=\s*[\x22\x27]([^\x22\x27]+)[\x22\x27]\s+name\s*=\s*[\x22\x27]logintoken[\x22\x27]')
    }
    if (-not $tokenMatch.Success) { throw 'LOGIN_TOKEN_NOT_FOUND' }
    $logintoken = $tokenMatch.Groups[1].Value

    $form = @{
        username   = $Credential.Username
        password   = $Credential.Password
        logintoken = $logintoken
    }
    [void](Invoke-WebRequest -Uri $LoginUrl -Method Post -Body $form -WebSession $session -UseBasicParsing -TimeoutSec $RequestTimeout -Headers $RequestHeaders)

    $my = Invoke-WebRequest -Uri $MyUrl -Method Get -WebSession $session -UseBasicParsing -TimeoutSec $RequestTimeout -Headers $RequestHeaders
    $myHtml = [string]$my.Content
    if ($myHtml -notmatch 'Мои курсы' -and $myHtml -notmatch 'My courses') { throw 'LOGIN_FAILED' }

    return [pscustomobject]@{ Session = $session; MyHtml = $myHtml }
}

function Get-AsuPageIdentity {
    param([Parameter(Mandatory = $true)][string]$Html)
    $sesskey = ''
    $userId = 0

    $m = [regex]::Match($Html, '(?i)"sesskey"\s*:\s*"([^"]+)"')
    if ($m.Success) { $sesskey = $m.Groups[1].Value }
    $m = [regex]::Match($Html, '(?i)"userid"\s*:\s*(\d+)')
    if ($m.Success) { $userId = [int]$m.Groups[1].Value }

    if (-not $sesskey -or $userId -le 0) { throw 'SESSION_IDENTITY_NOT_FOUND' }
    return [pscustomobject]@{ SessKey = $sesskey; UserId = $userId }
}

# The user only wants their own group. Everything else is noise, even when
# Moodle lists it under a familiar course name.
function ConvertTo-AsuGroupText {
    param([string]$Text)
    $value = [string]$Text
    if (-not $value) { return '' }
    $value = $value.ToLowerInvariant()
    $value = $value -replace '[–—−]', '-'
    return $value
}

# Our group in ANY notation: "2.510-2", "2 510 2", "25102", "2-510-2",
# "2/510/2", "2.510(2)", "510-1,2". Digits matter, separators do not.
function Test-AsuOwnGroupStrict {
    param([string]$Text)
    $value = ConvertTo-AsuGroupText $Text
    if (-not $value) { return $false }
    if ($value -match '(?i)(?<!\d)2[\s.,\-_/\\]*5[\s.,\-_/\\]*10[\s.,\-_/\\]*2(?!\d)') { return $true }
    if ($value -match '(?i)(?<!\d)25102(?!\d)') { return $true }
    return $false
}

# Explicitly another group (used to drop foreign items).
function Test-AsuForeignGroup {
    param([string]$Text)
    $value = ConvertTo-AsuGroupText $Text
    if (-not $value) { return $false }
    if (Test-AsuOwnGroupStrict $value) { return $false }
    if ($value -match '(?i)(?<!\d)(?:[1345][\s.,\-_/\\]*[1-5]|2[\s.,\-_/\\]*60[12]|8[\s.,\-_/\\]*228)(?!\d)') { return $true }
    if ($value -match '(?i)(?<!\d)\d{1,2}[\s.,\-]?\d{3}(?:[\s.,\-/]?\d)?(?!\d)') { return $true }
    return $false
}

function Test-AsuOwnGroup {
    param([string]$Text)
    $value = [string]$Text
    if (-not $value) { return $true }
    if (Test-AsuOwnGroupStrict $value) { return $true }
    if (Test-AsuForeignGroup $value) { return $false }
    return $true
}


# ---------------------------------------------------------------------------
# Relevance and assignment kind.
# ---------------------------------------------------------------------------
function Get-AsuItemRelevance {
    param(
        [string]$Text,
        [string]$Course = '',
        [string[]]$KnownCourses = @()
    )
    $value = [string]$Text
    if (Test-AsuOwnGroupStrict $value) { return $true }
    if (Test-AsuForeignGroup $value) { return $false }
    if ($Course) {
        foreach ($known in @($KnownCourses)) {
            if (-not $known) { continue }
            if ($Course.IndexOf($known, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true }
        }
    }
    return $false
}

# Only an explicit mention of our group counts here. Course names alone are
# unreliable: the same course is taught to several groups.
function Get-AsuItemRelevanceStrict {
    param([string]$Text)
    if (Test-AsuOwnGroupStrict $Text) { return $true }
    return $false
}

function Get-AssignmentKind {
    param([string]$Title, [string]$State = '', [string]$StateText = '')
    $t = (([string]$Title) + ' ' + ([string]$StateText))
    if ($t -match '(?i)экзамен|зачёт|зачет') { return 'exam' }
    if ($t -match '(?i)\bтест|quiz|контрольн') { return 'test' }
    if ($t -match '(?i)лекц') { return 'lecture' }
    if ($t -match '(?i)практик|семинар') { return 'practice' }
    if ($t -match '(?i)эссе|реферат|доклад|сочинен|отзыв|feedback') { return 'feedback' }
    if ($t -match '(?i)задани|домашн|\bдз\b|практическ') { return 'homework' }
    return 'other'
}

# ---------------------------------------------------------------------------
# Notifications.
# ---------------------------------------------------------------------------
function Get-AsuNotifications {
    param(
        [Parameter(Mandatory = $true)]$Session,
        [Parameter(Mandatory = $true)][string]$SessKey,
        [Parameter(Mandatory = $true)][int]$UserId,
        [string[]]$KnownCourses = @()
    )

    $uri = "$Base/lib/ajax/service.php?sesskey=$([Uri]::EscapeDataString($SessKey))&info=message_popup_get_popup_notifications"
    $body = '[{"index":0,"methodname":"message_popup_get_popup_notifications","args":{"useridto":' + [string]$UserId + ',"limit":100,"offset":0}}]'
    $response = Invoke-WebRequest -Uri $uri -Method Post -Body $body -ContentType 'application/json' -WebSession $Session -UseBasicParsing -TimeoutSec $RequestTimeout -Headers $RequestHeaders
    $parsed = [string]$response.Content | ConvertFrom-Json

    $list = @()
    if ($null -ne $parsed) { $list = @($parsed) }
    $data = $null
    if ($list.Count -gt 0) { $data = Get-FieldValue $list[0] 'data' }
    $notifications = Get-FieldValue $data 'notifications'

    $out = New-Object 'System.Collections.Generic.List[object]'
    foreach ($item in @($notifications)) {
        if ($null -eq $item) { continue }

        $subject = [string](Get-FieldValue $item 'subject')
        $url = [string](Get-FieldValue $item 'contexturl')
        if ($url -and $url -notmatch '(?i)^https?://') { $url = $Base + $url }

        $contextName = [string](Get-FieldValue $item 'contexturlname')
        $course = ''
        $prefix = ''
        $prefixMatch = [regex]::Match($subject, '^\s*([^:]{2,60})\s*:\s*')
        if ($prefixMatch.Success) { $prefix = $prefixMatch.Groups[1].Value.Trim() }

        foreach ($known in @($KnownCourses)) {
            if (-not $known) { continue }
            if ($prefix -and $prefix.IndexOf($known, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $course = $prefix; break }
            if ($subject.IndexOf($known, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $course = $known; break }
        }
        if (-not $course -and $prefix -and $prefix -notmatch '(?i)срок сдачи|просрочено|новое содержимое|у вас есть') {
            $course = $prefix
        }
        if (-not $course) { $course = $contextName }

        $time = [long]0
        $rawTime = Get-FieldValue $item 'timecreated'
        if ($rawTime) { try { $time = [long]$rawTime } catch { $time = 0 } }

        [void]$out.Add([ordered]@{
            id       = Get-FieldValue $item 'id'
            subject  = $subject
            course   = $course
            url      = $url
            time     = $time
            timeText = [string](Get-FieldValue $item 'timecreatedpretty')
            read     = ConvertTo-AsuBool (Get-FieldValue $item 'read')
            kind     = Get-NotificationKind $subject
        })
    }
    return $out.ToArray()
}

# ---------------------------------------------------------------------------
# Assignments.
# ---------------------------------------------------------------------------
# Fast path: one page per course contains every assignment with its title,
# deadline, submission status and grade. This avoids hundreds of single-page
# requests (and portal throttling) while keeping the whole assignment list.
function Get-AsuAssignmentsFromIndex {
    param(
        [Parameter(Mandatory = $true)]$Session,
        [Parameter(Mandatory = $true)][string[]]$CourseIds,
        [hashtable]$CourseNameMap = @{},
        [string[]]$KnownCourses = @()
    )

    $out = New-Object 'System.Collections.Generic.List[object]'
    foreach ($courseId in @($CourseIds)) {
        if (-not $courseId) { continue }
        $courseName = ''
        if ($CourseNameMap.ContainsKey([string]$courseId)) { $courseName = [string]$CourseNameMap[[string]$courseId] }
        try {
            $url = "$Base/mod/assign/index.php?id=$courseId"
            $response = Invoke-WebRequest -Uri $url -Method Get -WebSession $Session -UseBasicParsing -TimeoutSec 25 -Headers $RequestHeaders
            $html = [string]$response.Content
        } catch {
            continue
        }

        foreach ($tr in [regex]::Matches($html, '(?is)<tr[^>]*>(.*?)</tr>')) {
            $row = $tr.Groups[1].Value
            $cells = @()
            foreach ($td in [regex]::Matches($row, '(?is)<td\b[^>]*>(.*?)</td>')) {
                $text = [regex]::Replace($td.Groups[1].Value, '<[^>]+>', ' ')
                $text = [Net.WebUtility]::HtmlDecode($text)
                $cells += ([regex]::Replace($text, '\s+', ' ').Trim())
            }
            if ($cells.Count -lt 3) { continue }

            $link = [regex]::Match($row, '(?is)<a\b[^>]*href\s*=\s*[\x22\x27][^\x22\x27]*assign/view\.php\?id=(\d+)[^\x22\x27]*[\x22\x27][^>]*>(.*?)</a>')
            if (-not $link.Success) { continue }
            $id = [int]$link.Groups[1].Value
            $title = [regex]::Replace([Net.WebUtility]::HtmlDecode($link.Groups[2].Value), '<[^>]+>', ' ')
            $title = [regex]::Replace($title, '\s+', ' ').Trim()
            if (-not $title) { continue }

            $dueText = [string]$cells[2]
            $responseText = if ($cells.Count -gt 3) { [string]$cells[3] } else { '' }
            $grade = if ($cells.Count -gt 4) { [string]$cells[4] } else { '' }
            $due = Convert-RussianDueToEpoch $dueText

            $graded = ($grade -and $grade -ne '-')
            $notSubmittedText = ($responseText -match '(?i)не представлен|нет ответа|без ответа')
            $submitted = (-not $notSubmittedText -and $responseText -match '(?i)Отправлено|представлен')
            $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
            $closed = ($due.epoch -gt 0 -and $due.epoch -lt $now)
            if ($graded) { $state = 'graded' }
            elseif ($submitted) { $state = 'submitted' }
            elseif ($closed) { $state = 'not_submitted_closed' }
            else { $state = 'not_submitted_open' }

            $stateText = $responseText
            if ($graded) { $stateText = 'Оценено: ' + $grade }
            $canSubmit = (-not $graded -and -not $submitted -and -not $closed)

            $relevant = Get-AsuItemRelevanceStrict -Text ($title + ' ' + $courseName)

            [void]$out.Add([ordered]@{
                id         = $id
                title      = $title
                course     = $courseName
                subject    = $courseName
                state      = $state
                stateText  = $stateText
                due        = [long]$due.epoch
                dueText    = [string]$due.text
                grade      = $grade
                canSubmit  = [bool]$canSubmit
                overdue    = [bool]$closed
                url        = "$Base/mod/assign/view.php?id=$id"
                relevant   = [bool]$relevant
                kind       = Get-AssignmentKind -Title $title -State $state -StateText $stateText
            })
        }
    }
    return $out.ToArray()
}

function Get-AsuAssignmentIds {
    param(
        [string]$MyHtml = '',
        $Notifications = @(),
        $Session = $null,
        [string[]]$CourseIds = @()
    )

    $ids = New-Object 'System.Collections.Generic.List[int]'
    foreach ($m in [regex]::Matches([string]$MyHtml, '(?i)mod/assign/view\.php\?id=(\d+)')) {
        $id = [int]$m.Groups[1].Value
        if (-not $ids.Contains($id)) { [void]$ids.Add($id) }
    }
    foreach ($item in @($Notifications)) {
        $url = [string](Get-FieldValue $item 'url')
        foreach ($m in [regex]::Matches($url, '(?i)mod/assign/view\.php\?id=(\d+)')) {
            $id = [int]$m.Groups[1].Value
            if (-not $ids.Contains($id)) { [void]$ids.Add($id) }
        }
    }

    return $ids.ToArray()
}

function Get-AsuAssignment {
    param(
        [Parameter(Mandatory = $true)][int]$Id,
        [Parameter(Mandatory = $true)]$Session,
        [string[]]$KnownCourses = @()
    )

    $url = "$Base/mod/assign/view.php?id=$Id"
    $response = Invoke-WebRequest -Uri $url -Method Get -WebSession $Session -UseBasicParsing -TimeoutSec $RequestTimeout -Headers $RequestHeaders
    $html = [string]$response.Content
    $lines = @(Convert-HtmlToTextLines -Html $html)
    $flatText = ($lines -join ' ')

    $titleText = ''
    $titleMatch = [regex]::Match($html, '(?is)<title[^>]*>(.*?)</title>')
    if ($titleMatch.Success) {
        $titleText = [regex]::Replace([Net.WebUtility]::HtmlDecode($titleMatch.Groups[1].Value), '\s+', ' ').Trim()
    }

    $course = ''
    $title = $titleText
    $split = [regex]::Match($titleText, '^\s*(.+?)\s*:\s*(.+?)\s*$')
    if ($split.Success) {
        $course = $split.Groups[1].Value.Trim()
        $title = $split.Groups[2].Value.Trim()
    }
    $titleParts = $title -split '\s*\|\s*'
    if ($titleParts.Count -gt 1) { $title = $titleParts[0].Trim() }
    if ($course -match '(?i)^(?:Курс|Вход на сайт)$') { $course = '' }
    if (-not $course) {
        $crumb = [regex]::Match($html, '(?is)<nav[^>]*class="[^"]*breadcrumb[^"]*"[^>]*>(.*?)</nav>')
        if ($crumb.Success) {
            $anchors = [regex]::Matches($crumb.Groups[1].Value, '(?is)<a[^>]*>(.*?)</a>')
            if ($anchors.Count -ge 2) {
                $crumbText = [Net.WebUtility]::HtmlDecode($anchors[$anchors.Count - 2].Groups[1].Value)
                $course = [regex]::Replace($crumbText, '<[^>]+>', '').Trim()
            }
        }
    }
    if (-not $course -and $KnownCourses.Count -gt 0) {
        foreach ($known in $KnownCourses) {
            if ($titleText -like "*$known*") { $course = $known; break }
        }
    }

    # The deadline must come ONLY from the "Срок сдачи" line. Never scan the
    # rest of the page for dates (profile birthdays, footer text, etc.).
    $dueRaw = ''
    foreach ($line in $lines) {
        $dueLineMatch = [regex]::Match($line, '(?i)Срок\s+сдачи\s*:\s*(.+?)\s*$')
        if ($dueLineMatch.Success) { $dueRaw = $dueLineMatch.Groups[1].Value.Trim(); break }
    }
    if (-not $dueRaw) {
        $strongMatch = [regex]::Match($html, '(?is)<strong[^>]*>\s*Срок сдачи:\s*</strong>\s*([^<\r\n]+)')
        if ($strongMatch.Success) {
            $dueRaw = [regex]::Replace($strongMatch.Groups[1].Value, '<[^>]+>', ' ')
            $dueRaw = [regex]::Replace($dueRaw, '\s+', ' ').Trim()
        }
    }

    $due = [long]0
    $dueTextOut = ''
    if ($dueRaw) {
        $dueInfo = Convert-RussianDueToEpoch -Text $dueRaw
        if ([long]$dueInfo.epoch -gt 0) {
            $due = [long]$dueInfo.epoch
            $dueTextOut = $dueRaw
        }
    }

    $rows = @(Get-AsuTableRows -Html $html)

    # Status, grading and remaining time are taken only from their table cells.
    $responseStatus = Get-LabeledCellValue -Rows $rows -Label 'Состояние ответа на задание'
    $gradingCell = Get-LabeledCellValue -Rows $rows -Label 'Состояние оценивания'
    $remaining = Get-LabeledCellValue -Rows $rows -Label 'Оставшееся время'

    $grade = ''
    # Moodle uses either a number, "зачтено"/"незачтено" or simply "Да"/"Нет".
    # Keep any short non-date value from the grading/grade cells.
    foreach ($candidate in @($gradingCell, (Get-LabeledCellValue -Rows $rows -Label 'Оценка'))) {
        if ($grade) { break }
        $value = [regex]::Replace([string]$candidate, '\s+', ' ').Trim()
        if (-not $value) { continue }
        if ($value -match '(?i)Оценено|Состояние|Отправлено|Ожидает|не представлен') { continue }
        if ($value -match '\d{1,2}[.:]\d{2}') { continue }
        if ($value.Length -le 40) { $grade = $value }
    }

    $canSubmit = $false
    if ($html -match '(?is)name\s*=\s*[\x22\x27]?action[\x22\x27]?\s+value\s*=\s*[\x22\x27]?editsubmission') { $canSubmit = $true }
    if ($html -match '(?is)value\s*=\s*[\x22\x27]?editsubmission[\x22\x27]?\s+name\s*=\s*[\x22\x27]?action') { $canSubmit = $true }
    if ($html -match '(?is)action\s*=\s*[\x22\x27][^\x22\x27]*editsubmission') { $canSubmit = $true }
    if ($flatText -match '(?i)Добавить ответ на задание') { $canSubmit = $true }

    $submitted = ($responseStatus -match '(?i)Отправлено для оценивания') -or ($responseStatus -match '(?i)Ответ на задание представлен')
    $graded = (($gradingCell -match '(?i)^Оценено\b') -or ($responseStatus -match '(?i)^Оценено\b'))
    $positiveRemaining = ($remaining -match '(?i)осталось')
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $overdue = (($remaining -match '(?i)просрочено') -or (($due -gt 0) -and ($due -lt $now)))

    if ($graded) { $state = 'graded' }
    elseif ($submitted) { $state = 'submitted' }
    elseif ($canSubmit -or $positiveRemaining) { $state = 'not_submitted_open' }
    else { $state = 'not_submitted_closed' }

    $stateParts = @()
    if ($responseStatus) { $stateParts += $responseStatus }
    if ($gradingCell -and $graded) { $stateParts += $gradingCell }
    if ($remaining) { $stateParts += $remaining }
    $stateText = ($stateParts -join '; ')
    if (-not $stateText) { $stateText = 'Ответы на задание еще не представлены' }

    # Relevance: our group wins over everything. An item is dropped only when
    # it names a different group and never names ours.
    $relevant = Get-AsuItemRelevance -Text (([string]$title) + ' ' + ([string]$course)) -Course $course -KnownCourses $KnownCourses
    return [ordered]@{
        id        = $Id
        title     = $title
        course    = $course
        url       = $url
        due       = $due
        dueText   = $dueTextOut
        state     = $state
        stateText = $stateText
        canSubmit = [bool]$canSubmit
        overdue   = [bool]$overdue
        grade     = $grade
        relevant  = [bool]$relevant
        kind      = Get-AssignmentKind -Title $title -State $state -StateText $stateText
    }
}

# ---------------------------------------------------------------------------
# Absences (attendance).
# ---------------------------------------------------------------------------
function Get-AsuAbsences {
    param(
        [Parameter(Mandatory = $true)]$Session,
        [Parameter(Mandatory = $true)][string]$MyHtml
    )

    $attendance = @{
        '528267' = 'ОРГ'
        '354497' = 'СТАТ'
    }
    $lastCourse = ''
    $linkPattern = '(?is)<a\b[^>]*href\s*=\s*[\x22\x27]([^\x22\x27]+)[\x22\x27][^>]*>(.*?)</a>'
    foreach ($link in [regex]::Matches($MyHtml, $linkPattern)) {
        $href = [Net.WebUtility]::HtmlDecode($link.Groups[1].Value)
        $label = [Net.WebUtility]::HtmlDecode([regex]::Replace($link.Groups[2].Value, '<[^>]+>', ' '))
        $label = [regex]::Replace($label, '\s+', ' ').Trim()
        if ($href -match '(?i)/course/view\.php\?id=\d+') { $lastCourse = $label }
        $m = [regex]::Match($href, '(?i)/mod/attendance/view\.php\?id=(\d+)')
        if ($m.Success) {
            $id = $m.Groups[1].Value
            if ($lastCourse) { $attendance[$id] = $lastCourse }
            elseif (-not $attendance.ContainsKey($id)) { $attendance[$id] = 'Посещаемость' }
        }
    }

    $out = New-Object 'System.Collections.Generic.List[object]'
    foreach ($key in @($attendance.Keys)) {
        $id = [string]$key
        $course = [string]$attendance[$id]
        $url = "$Base/mod/attendance/view.php?id=$id&view=5"

        try {
            Start-Sleep -Milliseconds 300
            $response = Invoke-WebRequest -Uri $url -Method Get -WebSession $Session -UseBasicParsing -TimeoutSec $RequestTimeout -Headers $RequestHeaders
            $html = [string]$response.Content
            $rows = @(Get-AsuAttendanceRows -Html $html)
            if ($rows.Count -eq 0) {
                # Occasionally Moodle serves an intermediate page; retry once.
                Start-Sleep -Milliseconds 800
                $response = Invoke-WebRequest -Uri $url -Method Get -WebSession $Session -UseBasicParsing -TimeoutSec $RequestTimeout -Headers $RequestHeaders
                $html = [string]$response.Content
                $rows = @(Get-AsuAttendanceRows -Html $html)
            }

            foreach ($row in $rows) {
                if ($row.isHeader) { continue }
                $date = [string]$row.date
                # Only real dated class rows are absences. Summary/footer rows
                # such as "Посещенные занятия:" must never be included.
                if ($date -notmatch '^\s*\d{2}\.\d{2}\.\d{2,4}') { continue }

                $description = [string]$row.description
                $status = ([string]$row.status).Trim()
                if (-not $status) { $status = 'не отмечено' }

                [void]$out.Add([ordered]@{
                    course      = $course
                    date        = $date
                    description = $description
                    status      = $status
                    url         = $url
                })
            }
        } catch {
            # Skip a failed attendance page; other courses are still collected.
        }
    }
    return $out.ToArray()
}

# ---------------------------------------------------------------------------
# Grades from the Moodle grade reports.
# ---------------------------------------------------------------------------
function ConvertFrom-GradeText {
    param([string]$Text)
    if (-not $Text) { return $null }
    $m = [regex]::Match([string]$Text, '(?<!\d)(\d+(?:[.,]\d+)?)(?!\d)')
    if (-not $m.Success) { return $null }
    try { return [double]($m.Groups[1].Value -replace ',', '.') } catch { return $null }
}

function Get-AsuCellText {
    param([string]$Html)
    $text = [regex]::Replace([string]$Html, '<[^>]+>', ' ')
    $text = [Net.WebUtility]::HtmlDecode($text)
    return ([regex]::Replace($text, '\s+', ' ').Trim())
}

# Course list + totals from "Оценки" (grade overview).
function Get-AsuGradeCourses {
    param([Parameter(Mandatory = $true)]$Session)

    $url = "$Base/grade/report/overview/index.php"
    $out = New-Object 'System.Collections.Generic.List[object]'
    try {
        $response = Invoke-WebRequest -Uri $url -Method Get -WebSession $Session -UseBasicParsing -TimeoutSec $RequestTimeout -Headers $RequestHeaders
        $html = [string]$response.Content
    } catch {
        return $out.ToArray()
    }

    foreach ($tr in [regex]::Matches($html, '(?is)<tr[^>]*>(.*?)</tr>')) {
        $row = $tr.Groups[1].Value
        $cells = @()
        foreach ($td in [regex]::Matches($row, '(?is)<t[dh]\b[^>]*>(.*?)</t[dh]>')) {
            $cells += (Get-AsuCellText $td.Groups[1].Value)
        }
        if ($cells.Count -lt 3) { continue }
        $name = [string]$cells[0]
        $grade = [string]$cells[1]
        $place = [string]$cells[2]
        if (-not $name -or $name -match '(?i)^название курса$|^курс$') { continue }
        if ($name -match '(?i)ФГБОУ|служба технической поддержки|время работы') { continue }

        $courseId = ''
        $userId = ''
        $link = [regex]::Match($row, '(?i)course/user\.php\?mode=grade(?:&amp;|&)id=(\d+)(?:&amp;|&)user=(\d+)')
        if ($link.Success) {
            $courseId = $link.Groups[1].Value
            $userId = $link.Groups[2].Value
        } else {
            $link = [regex]::Match($row, '(?i)grade/report/user/index\.php\?id=(\d+)')
            if ($link.Success) { $courseId = $link.Groups[1].Value }
        }

        [void]$out.Add([ordered]@{
            courseId    = $courseId
            userId      = $userId
            course      = $name
            grade       = $grade
            gradeValue  = (ConvertFrom-GradeText $grade)
            place       = $place
            url         = $(if ($courseId) { "$Base/grade/report/user/index.php?id=$courseId" } else { $url })
        })
    }
    return $out.ToArray()
}

function Get-AsuGradeDetail {
    param(
        [Parameter(Mandatory = $true)]$Session,
        [Parameter(Mandatory = $true)][string]$CourseId,
        [string]$UserId = ''
    )

    $result = [ordered]@{
        grade      = ''
        gradeValue = $null
        range      = ''
        percent    = ''
        percentValue = $null
        place      = ''
        categories = @()
        items      = @()
    }

    $url = "$Base/grade/report/user/index.php?id=$CourseId"
    if ($UserId) { $url = $url + '&userid=' + $UserId }
    try {
        $response = Invoke-WebRequest -Uri $url -Method Get -WebSession $Session -UseBasicParsing -TimeoutSec $RequestTimeout -Headers $RequestHeaders
        $html = [string]$response.Content
    } catch {
        return $result
    }

    $categories = New-Object 'System.Collections.Generic.List[object]'
    $items = New-Object 'System.Collections.Generic.List[object]'
    $currentCategory = ''

    foreach ($tr in [regex]::Matches($html, '(?is)<tr[^>]*>(.*?)</tr>')) {
        $row = $tr.Groups[1].Value
        $cells = @()
        foreach ($td in [regex]::Matches($row, '(?is)<t[dh]\b[^>]*>(.*?)</t[dh]>')) {
            $cells += (Get-AsuCellText $td.Groups[1].Value)
        }
        if ($cells.Count -eq 0) { continue }

        # Category header row (single cell).
        if ($cells.Count -eq 1) {
            $only = [string]$cells[0]
            if ($only -and $only -notmatch '(?i)элемент оценивания|ФГБОУ|служба|время работы') {
                $currentCategory = $only
            }
            continue
        }
        if ($cells.Count -lt 4) { continue }

        $name = [string]$cells[0]
        if (-not $name) { continue }
        if ($name -match '(?i)^элемент оценивания$|^название$|ФГБОУ|служба технической поддержки') { continue }

        $weight = if ($cells.Count -gt 1) { [string]$cells[1] } else { '' }
        $grade = if ($cells.Count -gt 2) { [string]$cells[2] } else { '' }
        $range = if ($cells.Count -gt 3) { [string]$cells[3] } else { '' }
        $percent = if ($cells.Count -gt 4) { [string]$cells[4] } else { '' }
        $place = if ($cells.Count -gt 5) { [string]$cells[5] } else { '' }
        $contribution = if ($cells.Count -gt 7) { [string]$cells[7] } else { '' }

        $grade = [regex]::Replace($grade, '(?i)\s*Анализ оценок.*$', '').Trim()
        if ($grade -match '^\s*[-–—]\s*$') { $grade = '' }
        if ($percent -match '^\s*[-–—]\s*$') { $percent = '' }

        if ($name -match '^(?i)Итоговая оценка') {
            if ($name -match '(?i)за курс') {
                $result.grade = $grade
                $result.gradeValue = ConvertFrom-GradeText $grade
                $result.range = $range
                $result.percent = $percent
                $result.percentValue = ConvertFrom-GradeText $percent
                $result.place = $place
            } else {
                [void]$categories.Add([ordered]@{
                    name         = ([regex]::Replace($name, '^(?i)Итоговая оценка\s*', '')).Trim()
                    grade        = $grade
                    weight       = $weight
                    range        = $range
                    percent      = $percent
                    percentValue = ConvertFrom-GradeText $percent
                })
            }
            continue
        }

        $itemType = ''
        $itemTitle = $name
        $typeMatch = [regex]::Match($name, '^(Тест|Задание|Лекция|Экзамен|Зачёт|Зачет|Практика|Форум|Отзыв|Материал|Семинар|Вебинар)\s+(.+)$')
        if ($typeMatch.Success) {
            $itemType = $typeMatch.Groups[1].Value
            $itemTitle = $typeMatch.Groups[2].Value.Trim()
        }

        if (-not (Test-AsuOwnGroup -Text $itemTitle)) { continue }
        if (-not $grade -and -not $percent -and ($weight -match '(?i)пусто')) { continue }

        [void]$items.Add([ordered]@{
            category     = $currentCategory
            type         = $itemType
            title        = $itemTitle
            weight       = $weight
            grade        = $grade
            gradeValue   = (ConvertFrom-GradeText $grade)
            range        = $range
            percent      = $percent
            percentValue = (ConvertFrom-GradeText $percent)
            place        = $place
            contribution = $contribution
        })
        if ($items.Count -ge 80) { break }
    }

    $result.categories = $categories.ToArray()
    $result.items = $items.ToArray()
    return $result
}

# ---------------------------------------------------------------------------
# Semester grouping for grades.
# ---------------------------------------------------------------------------
function ConvertTo-AsuCourseKey {
    param([string]$Name)
    $value = ([string]$Name).ToLowerInvariant()
    $value = $value.Replace('ё', 'е')
    $value = $value -replace 'копия\s*\d*', ' '
    $value = $value -replace '[^a-z0-9а-я]+', ' '
    return ([regex]::Replace($value, '\s+', ' ').Trim())
}

function Get-AsuGradeSemester {
    param($Grade, $LkGrades)

    $own = Get-FieldValue $Grade 'semester'
    if ($own -and [int]$own -gt 0) { return [int]$own }

    $target = ConvertTo-AsuCourseKey ([string](Get-FieldValue $Grade 'course'))
    if (-not $target) { return 0 }

    $targetTokens = @($target -split ' ' | Where-Object { $_.Length -ge 4 })
    $bestScore = 0
    $bestSemester = 0
    $bestHasGrade = $false
    foreach ($lk in @($LkGrades)) {
        if ($null -eq $lk) { continue }
        $candidate = ConvertTo-AsuCourseKey ([string](Get-FieldValue $lk 'course'))
        if (-not $candidate) { continue }
        $score = 0
        if ($candidate -eq $target) { $score = 100 }
        elseif ($candidate.Contains($target) -or $target.Contains($candidate)) { $score = 80 }
        else {
            foreach ($token in @($targetTokens)) {
                if ($candidate -match ('\b' + [regex]::Escape($token) + '\b')) { $score += 20 }
            }
        }
        if ($score -lt 40) { continue }
        $semester = [int](Get-FieldValue $lk 'semester')
        if ($semester -le 0) { continue }
        $hasGrade = [bool](Get-FieldValue $lk 'grade')
        if ($score -gt $bestScore -or ($score -eq $bestScore -and $hasGrade -and -not $bestHasGrade) -or ($score -eq $bestScore -and $hasGrade -eq $bestHasGrade -and $semester -lt $bestSemester)) {
            $bestScore = $score
            $bestSemester = $semester
            $bestHasGrade = $hasGrade
        }
    }
    return $bestSemester
}

function Set-AsuGradeSemesters {
    param($Grades, $LkGrades)
    foreach ($grade in @($Grades)) {
        if ($null -eq $grade) { continue }
        $semester = Get-AsuGradeSemester -Grade $grade -LkGrades $LkGrades
        $grade.semester = $semester
        if (-not (Get-FieldValue $grade 'year')) {
            if ($semester -le 2 -and $semester -gt 0) { $grade.year = '2025-2026' }
            elseif ($semester -le 4) { $grade.year = '2026-2027' }
            elseif ($semester -le 6) { $grade.year = '2027-2028' }
            elseif ($semester -le 8) { $grade.year = '2028-2029' }
            else { $grade.year = '2029-2030' }
        }
    }
    return $Grades
}

function Get-AsuGrades {
    param(
        [Parameter(Mandatory = $true)]$Session,
        [Parameter(Mandatory = $true)][int]$UserId
    )

    $courses = @(Get-AsuGradeCourses -Session $Session)
    $out = New-Object 'System.Collections.Generic.List[object]'
    foreach ($course in $courses) {
        $entry = [ordered]@{
            id         = ('course-' + [string]$course.courseId)
            courseId   = [string]$course.courseId
            course     = [string]$course.course
            grade      = [string]$course.grade
            gradeValue = $course.gradeValue
            range      = ''
            percent    = ''
            percentValue = $null
            place      = [string]$course.place
            url        = [string]$course.url
            categories = @()
            items      = @()
        }
        $hasNumeric = ($null -ne $course.gradeValue)
        if ($course.courseId) {
            Start-Sleep -Milliseconds 150
            $detail = Get-AsuGradeDetail -Session $Session -CourseId ([string]$course.courseId) -UserId ([string]$UserId)
            if ($detail.grade) { $entry.grade = $detail.grade }
            if ($null -ne $detail.gradeValue) { $entry.gradeValue = $detail.gradeValue }
            $entry.range = $detail.range
            $entry.percent = $detail.percent
            $entry.percentValue = $detail.percentValue
            if ($detail.place) { $entry.place = $detail.place }
            $entry.categories = $detail.categories
            $entry.items = $detail.items
        }
        [void]$out.Add($entry)
    }
    return $out.ToArray()
}

# ---------------------------------------------------------------------------
# Main loop.
# ---------------------------------------------------------------------------
function New-AsuPayload {
    param(
        [bool]$Connected,
        [string]$LastError,
        [string]$User,
        $Assignments,
        $Notifications,
        $Absences,
        $Grades = @(),
        $Attendance = $null,
        $Schedule = $null
    )
    return [ordered]@{
        schema        = 1
        connected     = $Connected
        user          = $User
        lastCheck     = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        lastError     = $LastError
        assignments   = @($Assignments)
        notifications = @($Notifications)
        absences      = @($Absences)
        grades        = @($Grades)
        attendance    = $Attendance
        timetable     = $Schedule
        groups        = @('2.510-2')
    }
}

while ($true) {
    $pollSeconds = 18000
    try { $pollSeconds = Get-AsuPollSeconds } catch { $pollSeconds = 18000 }

    $previous = $null
    try { $previous = Read-JsonFile $outputPath $null } catch { $previous = $null }

    $passwordForRedaction = ''
    try {
        $credential = Get-AsuCredential $accountPath
        $passwordForRedaction = $credential.Password

        $connection = Open-AsuSession -Credential $credential
        $myHtml = $connection.MyHtml
        $session = $connection.Session

        $identity = Get-AsuPageIdentity -Html $myHtml
        $courseNames = @(Get-MyCourseNames -Html $myHtml)
        $allKnownCourses = @($KnownCourseNames) + $courseNames

        $courseIds = @()
        $courseNameMap = @{}
        foreach ($m in [regex]::Matches($myHtml, '(?i)course/view\.php\?id=(\d+)')) {
            $id = [string]$m.Groups[1].Value
            if ($courseIds -notcontains $id) { $courseIds += $id }
        }
        foreach ($m in [regex]::Matches($myHtml, '(?is)<a\b[^>]*href\s*=\s*[\x22\x27][^\x22\x27]*course/view\.php\?id=(\d+)[^\x22\x27]*[\x22\x27][^>]*>(.*?)</a>')) {
            $label = [regex]::Replace($m.Groups[2].Value, '<[^>]+>', ' ')
            $label = [regex]::Replace([Net.WebUtility]::HtmlDecode($label), '\s+', ' ').Trim()
            if ($label) { $courseNameMap[[string]$m.Groups[1].Value] = $label }
        }

        $notifications = @(Get-AsuNotifications -Session $session -SessKey $identity.SessKey -UserId $identity.UserId -KnownCourses $allKnownCourses)
        $notifications = @($notifications | Where-Object { Get-AsuItemRelevance -Text (([string]$_.subject) + ' ' + ([string]$_.course)) -Course ([string]$_.course) -KnownCourses $allKnownCourses })
        $ids = @(Get-AsuAssignmentIds -MyHtml $myHtml -Notifications $notifications)

        $assignments = New-Object 'System.Collections.Generic.List[object]'
        $indexAssignments = @(Get-AsuAssignmentsFromIndex -Session $session -CourseIds $courseIds -CourseNameMap $courseNameMap -KnownCourses $allKnownCourses)
        $indexIds = @{}
        foreach ($entry in $indexAssignments) {
            $indexIds[[int]$entry.id] = $true
            [void]$assignments.Add($entry)
        }
        # Anything linked from /my/ or notifications but missing in a course
        # index is still fetched from its own page.
        foreach ($id in $ids) {
            if ($indexIds.ContainsKey([int]$id)) { continue }
            Start-Sleep -Milliseconds 150
            try {
                [void]$assignments.Add((Get-AsuAssignment -Id $id -Session $session -KnownCourses $allKnownCourses))
            } catch {
                # Keep other assignments if one page fails to load.
            }
        }

        $absences = @(Get-AsuAbsences -Session $session -MyHtml $myHtml)
        $grades = @(Get-AsuGrades -Session $session -UserId $identity.UserId)
        $gradeList = New-Object 'System.Collections.Generic.List[object]'
        foreach ($entry in $grades) { if ($entry) { [void]$gradeList.Add($entry) } }

        $lkPlan = $null
        try {
            $debugDir = if ($env:ASU_CLOUD -eq '1') { '' } else { Join-Path $dataDir 'lk_debug' }
            $lkPlan = Get-LkPlanData -AccountPath (Join-Path $dataDir 'lk_account.json') -DebugDir $debugDir
        } catch {
            $lkPlan = [ordered]@{ configured = $false; error = 'LK_UNAVAILABLE'; overallPercent = $null; byCourse = @(); grades = @() }
        }
        $attendance = $lkPlan
        if ($null -ne $lkPlan -and @($lkPlan.grades).Count -gt 0) {
            # Grades from "Мой учебный план" are the primary source for subject marks.
            foreach ($lkGrade in @($lkPlan.grades)) {
                if (-not $lkGrade.grade) { continue }
                $existing = $null
                foreach ($gradeEntry in $grades) {
                    if ([string]$gradeEntry.course -eq [string]$lkGrade.course) { $existing = $gradeEntry; break }
                }
                if ($null -ne $existing) {
                    $existing.lkGrade = $lkGrade
                    $existing.lkMark = $lkGrade.grade
                } else {
                    [void]$gradeList.Add($lkGrade)
                }
            }
            $grades = $gradeList.ToArray()
        }
        $grades = @(Set-AsuGradeSemesters -Grades $grades -LkGrades @($lkPlan.grades))
        $timetable = if ($null -ne $lkPlan) { Get-FieldValue $lkPlan 'timetable' } else { $null }

        $payload = New-AsuPayload -Connected $true -LastError '' -User $credential.Username -Assignments $assignments.ToArray() -Notifications $notifications -Absences $absences -Grades $grades -Attendance $attendance -Schedule $timetable
        Write-JsonFileAtomic $outputPath $payload
        Write-Output ("[ASU] OK: assignments={0}, notifications={1}, absences={2}, grades={3}" -f $assignments.Count, $notifications.Count, $absences.Count, $grades.Count)
    } catch {
        $message = $_.Exception.Message
        if (-not $message) { $message = $_.ToString() }
        $message = Protect-ErrorText -Text $message -Password $passwordForRedaction

        $prevAssignments = @()
        $prevNotifications = @()
        $prevAbsences = @()
        $prevGrades = @()
        $prevAttendance = $null
        $prevTimetable = $null
        $user = 'reutov.25102'
        if ($null -ne $previous) {
            $previousUser = Get-FieldValue $previous 'user'
            if ($previousUser) { $user = [string]$previousUser }
            $value = Get-FieldValue $previous 'assignments'
            if ($value) { $prevAssignments = @($value) }
            $value = Get-FieldValue $previous 'notifications'
            if ($value) { $prevNotifications = @($value) }
            $value = Get-FieldValue $previous 'absences'
            if ($value) { $prevAbsences = @($value) }
            $value = Get-FieldValue $previous 'grades'
            if ($value) { $prevGrades = @($value) }
            $value = Get-FieldValue $previous 'attendance'
            if ($null -ne $value) { $prevAttendance = $value }
            $value = Get-FieldValue $previous 'timetable'
            if ($null -ne $value) { $prevTimetable = $value }
        }

        $payload = New-AsuPayload -Connected $false -LastError $message -User $user -Assignments $prevAssignments -Notifications $prevNotifications -Absences $prevAbsences -Grades $prevGrades -Attendance $prevAttendance -Schedule $prevTimetable
        try { Write-JsonFileAtomic $outputPath $payload } catch { Write-Output '[ASU] WARN: could not write error state' }
        Write-Output ("[ASU] ERROR: {0}" -f $message)
    }

    if ($Once) { break }
    Start-Sleep -Seconds $pollSeconds
}
