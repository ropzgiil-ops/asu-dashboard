# ASU student cabinet (lk.asu.ru) reader for the dashboard.
# Uses the same credentials as the Moodle portal (data/asu_account.json).
# Source: Личный кабинет -> Студент -> Мой учебный план -> Посещаемость занятий.

$script:LkBase = 'https://lk.asu.ru'
$script:LkUserAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

function Get-LkCredential {
    param([Parameter(Mandatory = $true)][string]$Path)

    # A separate file is optional; otherwise reuse the portal credentials.
    # Cloud runs supply credentials as GitHub Actions secrets.
    $cloudLogin = $env:LK_LOGIN
    $cloudPassword = $env:LK_PASSWORD
    if (-not $cloudLogin -and $env:ASU_LOGIN) { $cloudLogin = $env:ASU_LOGIN }
    if (-not $cloudPassword -and $env:ASU_PASSWORD) { $cloudPassword = $env:ASU_PASSWORD }
    if ($cloudLogin -and $cloudPassword) {
        $login = $cloudLogin
        if ($login -notmatch '\\|@') { $login = 'STUD\' + $login }
        return [pscustomobject]@{ Username = $login; Password = $cloudPassword }
    }

    $accountPath = $Path
    if (-not (Test-Path -LiteralPath $accountPath)) {
        $accountPath = Join-Path (Split-Path -Parent $Path) 'asu_account.json'
    }
    if (-not (Test-Path -LiteralPath $accountPath)) { return $null }

    $account = Read-JsonFile $accountPath $null
    if ($null -eq $account) { return $null }
    $username = [string](Get-FieldValue $account 'username')
    $encrypted = [string](Get-FieldValue $account 'passwordEncrypted')
    if (-not $username -or -not $encrypted) { return $null }

    $secure = ConvertTo-SecureString $encrypted
    $bstr = [IntPtr]::Zero
    $password = ''
    try {
        $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
        $password = [Runtime.InteropServices.Marshal]::PtrToStringUni($bstr)
    } finally {
        if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    }
    if ($username -match '\\|@') { $login = $username } else { $login = 'STUD\' + $username }
    return [pscustomobject]@{ Username = $login; Password = $password }
}

function Open-LkSession {
    param([Parameter(Mandatory = $true)]$Credential)

    $session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
    $session.UserAgent = $script:LkUserAgent
    try { [void](Invoke-WebRequest -Uri ($script:LkBase + '/') -Method Get -WebSession $session -UseBasicParsing -TimeoutSec 120) } catch { }

    # The login form answers only to XHR requests.
    $headers = @{
        'Accept-Language'  = 'ru-RU,ru;q=0.9'
        'X-Requested-With' = 'XMLHttpRequest'
        'Referer'          = ($script:LkBase + '/')
    }
    $form = @{
        form_action    = 'auth_login'
        auth_user_name = $Credential.Username
        auth_user_pass = $Credential.Password
        remember_me    = 'y'
    }
    $response = Invoke-WebRequest -Uri ($script:LkBase + '/') -Method Post -Body $form -WebSession $session -UseBasicParsing -TimeoutSec 120 -Headers $headers
    $html = [string]$response.Content
    if ($html -match '(?i)auth_dialog_form') { throw 'LK_LOGIN_FAILED' }
    return $session
}

function Get-LkPage {
    param($Session, [string]$Url, [hashtable]$Headers = @{})
    $requestHeaders = @{ 'Accept-Language' = 'ru-RU,ru;q=0.9' }
    foreach ($key in @($Headers.Keys)) { $requestHeaders[$key] = $Headers[$key] }
    $absolute = $Url
    if ($absolute.StartsWith('/')) { $absolute = $script:LkBase + $absolute }
    elseif ($absolute -notmatch '^https?://') { $absolute = $script:LkBase + '/' + $absolute }
    $response = Invoke-WebRequest -Uri $absolute -Method Get -WebSession $Session -UseBasicParsing -TimeoutSec 120 -Headers $requestHeaders
    return [pscustomobject]@{ Url = $absolute; Html = [string]$response.Content }
}

function Get-LkCellText {
    param([string]$Html)
    $text = [regex]::Replace([string]$Html, '<[^>]+>', ' ')
    $text = [Net.WebUtility]::HtmlDecode($text)
    return ([regex]::Replace($text, '\s+', ' ').Trim())
}

function ConvertFrom-LkNumber {
    param([string]$Text)
    if (-not $Text) { return $null }
    $m = [regex]::Match([string]$Text, '(?<!\d)(\d+(?:[.,]\d+)?)(?!\d)')
    if (-not $m.Success) { return $null }
    try { return [double]($m.Groups[1].Value -replace ',', '.') } catch { return $null }
}

function Get-LkTableRows {
    param([string]$Html)
    $rows = New-Object 'System.Collections.Generic.List[object]'
    foreach ($tr in [regex]::Matches([string]$Html, '(?is)<tr[^>]*>(.*?)</tr>')) {
        $cells = New-Object 'System.Collections.Generic.List[string]'
        foreach ($td in [regex]::Matches($tr.Groups[1].Value, '(?is)<t[dh]\b[^>]*>(.*?)</t[dh]>')) {
            [void]$cells.Add((Get-LkCellText $td.Groups[1].Value))
        }
        if ($cells.Count -gt 0) { [void]$rows.Add($cells.ToArray()) }
    }
    return $rows.ToArray()
}

function Get-LkDtDd {
    param([string]$Html)
    $pairs = New-Object 'System.Collections.Generic.List[object]'
    foreach ($m in [regex]::Matches([string]$Html, '(?is)<dt[^>]*>(.*?)</dt>\s*<dd[^>]*>(.*?)</dd>')) {
        [void]$pairs.Add([pscustomobject]@{
            Key   = (Get-LkCellText $m.Groups[1].Value)
            Value = (Get-LkCellText $m.Groups[2].Value)
        })
    }
    return $pairs.ToArray()
}

function Convert-LkGradeLabel {
    param([string]$Text)
    $value = ([string]$Text).Trim().ToLowerInvariant()
    if (-not $value) { return $null }
    if ($value -match 'неуд') { return 40 }
    if ($value -match 'удов') { return 60 }
    if ($value -match 'хор') { return 80 }
    if ($value -match 'отл') { return 100 }
    if ($value -match 'зач|проход') { return 100 }
    if ($value -match 'незач|незачет') { return 0 }
    return (ConvertFrom-LkNumber $value)
}

# Marks: Н (red) = absence, Д (brown) = remote, А (gray) = neutral, numbers = points.
function Get-LkJournalMarks {
    param([string]$Html)
    $out = New-Object 'System.Collections.Generic.List[object]'
    foreach ($div in [regex]::Matches([string]$Html, '(?is)<div>\s*<dt>(.*?)</dt>\s*<dd[^>]*>(.*?)</dd>\s*</div>')) {
        $date = Get-LkCellText $div.Groups[1].Value
        $dd = $div.Groups[2].Value
        if ($date -notmatch '\d{1,2}\.\d{1,2}') { continue }
        $hours = ConvertFrom-LkNumber (Get-LkCellText $dd)
        $markTags = @()
        foreach ($tag in [regex]::Matches($dd, '(?is)<span[^>]*class="[^"]*journal-tag[^"]*"[^>]*>(.*?)</span>')) {
            $markTags += (Get-LkCellText $tag.Groups[1].Value)
        }
        $markText = (@($markTags) -join ',')
        $neutral = @($markTags | Where-Object { $_ -match '^(А|а|В|в|О|о)$' }).Count -gt 0
        $absent = @($markTags | Where-Object { $_ -match '^(Н|н)$' }).Count -gt 0
        $remote = @($markTags | Where-Object { $_ -match '^(Д|д)$' }).Count -gt 0
        $points = $null
        foreach ($tag in @($markTags)) {
            $value = ConvertFrom-LkNumber $tag
            if ($null -ne $value) { $points = $value; break }
        }
        [void]$out.Add([ordered]@{
            date    = $date
            hours   = $hours
            mark    = $markText
            absent  = $absent
            remote  = $remote
            neutral = $neutral
            points  = $points
        })
    }
    return $out.ToArray()
}

# Grades from the "Учебный план" tables.
function Get-LkGrades {
    param([string]$Html)

    $out = New-Object 'System.Collections.Generic.List[object]'
    $year = ''
    $semester = ''
    foreach ($table in [regex]::Matches([string]$Html, '(?is)<table[^>]*>.*?</table>', [System.Text.RegularExpressions.RegexOptions]::Singleline)) {
        $tableHtml = $table.Value
        $rows = @(Get-LkTableRows -Html $tableHtml)
        if ($rows.Count -lt 2) { continue }

        $header = $null
        $map = @{}
        foreach ($cells in $rows) {
            $joined = ($cells -join ' ')
            if ($joined -match 'Дисциплина' -and $joined -match 'Оценка' -and $joined -match 'Вид контроля') {
                $header = $cells
                for ($c = 0; $c -lt $cells.Count; $c++) {
                    $h = ([string]$cells[$c]).ToLowerInvariant()
                    if ($h -match 'дисциплин') { $map['title'] = $c }
                    elseif ($h -match 'индекс') { $map['index'] = $c }
                    elseif ($h -match 'вид контроля') { $map['control'] = $c }
                    elseif ($h -match '^оценка') { $map['grade'] = $c }
                    elseif ($h -match '^дата') { $map['date'] = $c }
                    elseif ($h -match 'преподаватель') { $map['teacher'] = $c }
                }
                break
            }
        }
        if (-not $header -or -not $map.ContainsKey('title')) { continue }

        $before = $Html.Substring(0, $table.Index)
        $yearMatch = [regex]::Matches($before, 'Учебный год:\s*(\d{4}-\d{4})')
        if ($yearMatch.Count -gt 0) { $year = $yearMatch[$yearMatch.Count - 1].Groups[1].Value }

        foreach ($cells in $rows) {
            if ($cells -eq $header) { continue }
            $joined = ($cells -join ' ')
            $semMatch = [regex]::Match($joined, 'Семестр\s*(\d+)')
            if ($semMatch.Success) { $semester = $semMatch.Groups[1].Value; continue }
            if ($joined -match '^Итого') { continue }
            if ($cells[0] -notmatch '^\d+$') { continue }

            # Full rows have 12 columns; shorter rows use the header mapping.
            $idxTitle = if ($cells.Count -ge 12) { 2 } elseif ($map.ContainsKey('title')) { $map['title'] } else { -1 }
            $idxControl = if ($cells.Count -ge 12) { 8 } elseif ($map.ContainsKey('control')) { $map['control'] } else { -1 }
            $idxGrade = if ($cells.Count -ge 12) { 9 } elseif ($map.ContainsKey('grade')) { $map['grade'] } else { -1 }
            $idxDate = if ($cells.Count -ge 12) { 10 } elseif ($map.ContainsKey('date')) { $map['date'] } else { -1 }
            $idxTeacher = if ($cells.Count -ge 12) { 11 } elseif ($map.ContainsKey('teacher')) { $map['teacher'] } else { -1 }
            $title = if ($idxTitle -ge 0 -and $idxTitle -lt $cells.Count) { [string]$cells[$idxTitle] } else { '' }
            if (-not $title) { continue }
            $control = if ($idxControl -ge 0 -and $idxControl -lt $cells.Count) { [string]$cells[$idxControl] } else { '' }
            $grade = if ($idxGrade -ge 0 -and $idxGrade -lt $cells.Count) { [string]$cells[$idxGrade] } else { '' }
            $date = if ($idxDate -ge 0 -and $idxDate -lt $cells.Count) { [string]$cells[$idxDate] } else { '' }
            $teacher = if ($idxTeacher -ge 0 -and $idxTeacher -lt $cells.Count) { [string]$cells[$idxTeacher] } else { '' }

            [void]$out.Add([ordered]@{
                id         = ('lk-grade-' + $out.Count)
                course     = $title
                title      = $title
                grade      = $grade
                gradeValue = (Convert-LkGradeLabel $grade)
                percent    = $null
                percentValue = (Convert-LkGradeLabel $grade)
                control    = $control
                date       = $date
                teacher    = $teacher
                index      = $(if ($map.ContainsKey('index') -and $map['index'] -lt $cells.Count) { [string]$cells[$map['index']] } else { '' })
                year       = $year
                semester   = $semester
                source     = 'lk'
                url        = ($script:LkBase + '/student/plan/')
            })
        }
    }
    return $out.ToArray()
}

# Attendance from "Посещаемость занятий".
function Get-LkAttendanceData {
    param([string]$Html)

    $out = New-Object 'System.Collections.Generic.List[object]'
    $overallMissed = $null
    $overallPlanned = 0
    $overallHeld = 0

    $sections = [regex]::Matches([string]$Html, '(?is)data-journal-semester="\d+".*?(?=data-journal-semester="\d+"|data-toolbar="plan" data-tab="plan-subjects"|$)')
    foreach ($section in $sections) {
        $sectionHtml = $section.Value
        $statsMatch = [regex]::Match($sectionHtml, '(?is)<dl\s+class="stats"[^>]*>(.*?)</dl>')
        if ($statsMatch.Success) {
            foreach ($pair in @(Get-LkDtDd -Html $statsMatch.Groups[1].Value)) {
                if ($pair.Key -match 'пропущен') { $overallMissed = ConvertFrom-LkNumber $pair.Value }
                elseif ($pair.Key -match 'по плану') { $overallPlanned += [double](ConvertFrom-LkNumber $pair.Value) }
                elseif ($pair.Key -match 'занятий') { $overallHeld += [double](ConvertFrom-LkNumber $pair.Value) }
            }
        }

        $chunks = [regex]::Split($sectionHtml, '(?is)<div\s+class="journal-subject">')
        for ($i = 1; $i -lt $chunks.Count; $i++) {
            $chunk = $chunks[$i]
            $typeMatch = [regex]::Match($chunk, '(?is)<span[^>]*journal-subject-type[^>]*>(.*?)</span>')
            $titleMatch = [regex]::Match($chunk, '(?is)<span[^>]*journal-subject-title[^>]*>(.*?)</span>')
            if (-not $titleMatch.Success) { continue }
            $type = Get-LkCellText $typeMatch.Groups[1].Value
            $title = Get-LkCellText $titleMatch.Groups[1].Value

            $teacherMatch = [regex]::Match($chunk, '(?is)</span>\s*(<span[^>]*>[^<]{5,}</span>)')
            $teacher = ''
            if ($teacherMatch.Success) { $teacher = Get-LkCellText $teacherMatch.Groups[1].Value }

            $statsMatch = [regex]::Match($chunk, '(?is)<dl\s+class="journal-stats"[^>]*>(.*?)</dl>')
            $planned = $null; $held = $null; $missed = 0
            if ($statsMatch.Success) {
                foreach ($pair in @(Get-LkDtDd -Html $statsMatch.Groups[1].Value)) {
                    $value = ConvertFrom-LkNumber $pair.Value
                    if ($pair.Key -match 'по плану') { $planned = $value }
                    elseif ($pair.Key -match 'занятий') { $held = $value }
                    elseif ($pair.Key -match 'пропущен') { $missed = $value }
                }
            }

            $datesMatch = [regex]::Match($chunk, '(?is)<dl\s+class="journal-stats journal-stats-date"[^>]*>(.*?)</dl>')
            $marks = @()
            if ($datesMatch.Success) { $marks = @(Get-LkJournalMarks -Html $datesMatch.Groups[1].Value) }

            # Keep lectures, practicals and labs as separate rows: LK already
            # reports their hours and marks independently.
            $rowKey = $title + '|' + $type
            $existing = $null
            foreach ($row in $out) { if ($row.key -eq $rowKey) { $existing = $row; break } }
            if ($null -eq $existing) {
                $existing = [ordered]@{
                    key      = $rowKey
                    id       = ('lk-att-' + $out.Count)
                    course   = $title
                    type     = @()
                    teachers = @()
                    planned  = 0
                    held     = 0
                    absent   = 0
                    remote   = 0
                    percent  = $null
                    source   = 'lk'
                    marks    = (New-Object 'System.Collections.Generic.List[object]')
                }
                [void]$out.Add($existing)
            }
            if ($type -and $existing.type -notcontains $type) { $existing.type += $type }
            if ($teacher -and $existing.teachers -notcontains $teacher) { $existing.teachers += $teacher }
            if ($null -ne $planned) { $existing.planned += [double]$planned }
            if ($null -ne $held) { $existing.held += [double]$held }
            if ($null -ne $missed) { $existing.absent += [double]$missed }
            foreach ($mark in $marks) {
                if ($mark.absent -or $mark.remote -or $null -ne $mark.points) {
                    [void]$existing.marks.Add($mark)
                }
            }
        }
    }

    $rows = New-Object 'System.Collections.Generic.List[object]'
    foreach ($row in $out) {
        $row.Remove('key')
        $row.type = @($row.type)
        $row.teachers = @($row.teachers)
        $row.marks = @($row.marks | ForEach-Object { $_ })
        if ($row.held -gt 0) {
            $row.percent = [math]::Round((([double]$row.held - [double]$row.absent) / [double]$row.held) * 100, 1)
        } elseif ($row.planned -gt 0) {
            $row.percent = [math]::Round((([double]$row.planned - [double]$row.absent) / [double]$row.planned) * 100, 1)
        }
        $row.percent = [math]::Max(0, [math]::Min(100, [double]$row.percent))
        [void]$rows.Add($row)
    }

    $overall = $null
    if ($null -ne $overallMissed) { $overall = 100 - [double]$overallMissed }
    elseif ($overallHeld -gt 0) { $overall = [math]::Round((([double]$overallHeld - [double]$overallAbsent) / [double]$overallHeld) * 100, 1) }
    return [ordered]@{
        overallPercent = $(if ($null -ne $overall) { [math]::Round([double]$overall, 1) } else { $null })
        plannedHours   = $(if ($overallPlanned -gt 0) { $overallPlanned } else { $null })
        heldHours      = $(if ($overallHeld -gt 0) { $overallHeld } else { $null })
        missedPercent  = $overallMissed
        byCourse       = $rows.ToArray()
    }
}

# "Моё расписание" (ЛК /timetable/): a weekly grid with lessons per day.
function Get-LkTimetableEvents {
    param([string]$Html)

    $out = New-Object 'System.Collections.Generic.List[object]'
    $tableMatch = [regex]::Match([string]$Html, '(?is)<table\s+class="timetable-week"[^>]*>(.*?)</table>')
    if (-not $tableMatch.Success) { return $out.ToArray() }
    $table = $tableMatch.Groups[1].Value

    $days = @()
    $headMatch = [regex]::Match($table, '(?is)<thead[^>]*>(.*?)</thead>')
    if ($headMatch.Success) {
        foreach ($th in [regex]::Matches($headMatch.Groups[1].Value, '(?is)<th[^>]*>(.*?)</th>')) {
            $label = Get-LkCellText $th.Groups[1].Value
            if ($label) { $days += $label }
        }
    }

    $bodyMatch = [regex]::Match($table, '(?is)<tbody[^>]*>(.*?)</tbody>')
    if (-not $bodyMatch.Success) { return $out.ToArray() }
    foreach ($tr in [regex]::Matches($bodyMatch.Groups[1].Value, '(?is)<tr[^>]*>(.*?)</tr>')) {
        $cells = @()
        foreach ($td in [regex]::Matches($tr.Groups[1].Value, '(?is)<td[^>]*>(.*?)</td>')) {
            $cells += $td.Groups[1].Value
        }
        if ($cells.Count -lt 3) { continue }
        $pair = Get-LkCellText $cells[0]
        $start = Get-LkCellText $cells[1]

        for ($dayIndex = 2; $dayIndex -lt $cells.Count; $dayIndex++) {
            $cellHtml = [string]$cells[$dayIndex]
            $dayLabel = if ($dayIndex - 2 -lt $days.Count) { [string]$days[$dayIndex - 2] } else { '' }
            $today = $cellHtml -match '(?i)timetable-today'
            $pieces = [regex]::Split($cellHtml, '(?is)<div\s+class="timetable-event')
            for ($p = 1; $p -lt $pieces.Count; $p++) {
                $chunk = $pieces[$p]
                $lines = @()
                foreach ($line in [regex]::Matches($chunk, '(?is)<div[^>]*>(.*?)</div>')) {
                    $text = Get-LkCellText $line.Groups[1].Value
                    if ($text) { $lines += $text }
                }
                if (-not $lines.Count) { continue }

                $timeText = $lines[0]
                $subjectLine = $lines[1]
                $teacher = if ($lines.Count -gt 2) { $lines[2] } else { '' }
                $room = ''
                $roomMatch = [regex]::Match($chunk, '(?is)<span[^>]*timetable-event-room[^>]*>(.*?)</span>')
                if ($roomMatch.Success) { $room = Get-LkCellText $roomMatch.Groups[1].Value }
                if ($room -and $subjectLine.StartsWith($room)) { $subjectLine = $subjectLine.Substring($room.Length).Trim() }
                $subject = ([regex]::Replace($subjectLine, '\s+', ' ')).Trim()

                $kind = 'Занятие'
                if ($subject -match '(?i)^пр\.?з\.?') { $kind = 'Практика' }
                elseif ($subject -match '(?i)^лек') { $kind = 'Лекция' }
                elseif ($subject -match '(?i)^лаб') { $kind = 'Лабораторная' }
                elseif ($subject -match '(?i)^экзам|зач') { $kind = 'Экзамен/зачёт' }

                [void]$out.Add([ordered]@{
                    day    = $dayLabel
                    pair   = $pair
                    start  = $start
                    time   = $timeText
                    kind   = $kind
                    subject = $subject
                    teacher = $teacher
                    room    = $room
                    remote  = [bool]($subject -match '(?i)дистанционно|асинхронно|онлайн')
                    today   = [bool]$today
                })
            }
        }
    }
    return $out.ToArray()
}

function Get-LkPlanData {
    param(
        [Parameter(Mandatory = $true)][string]$AccountPath,
        [string]$DebugDir = ''
    )

    $credential = Get-LkCredential -Path $AccountPath
    if (-not $credential) {
        return [ordered]@{ configured = $false; error = 'LK_CREDENTIALS_MISSING'; overallPercent = $null; byCourse = @(); grades = @(); timetable = $null }
    }
    try {
        $session = Open-LkSession -Credential $credential
        $lkHome = Get-LkPage -Session $session -Url '/'
        $planPage = Get-LkPage -Session $session -Url '/student/plan/'

        # Pick the tab that matches our group (2.510-2).
        $sid = ''; $group = ''
        foreach ($m in [regex]::Matches($planPage.Html, '(?is)<span[^>]*class="[^"]*toolbar-tab[^"]*"[^>]*data-sid="(\d+)"[^>]*data-sg="([^"]+)"[^>]*>')) {
            $candidate = [Net.WebUtility]::HtmlDecode($m.Groups[2].Value)
            $sid = $m.Groups[1].Value
            $group = $candidate
            if ($candidate -match '(?i)2[\s.,\-/]*510[\s.,\-/]*2') { break }
        }
        if (-not $sid) {
            foreach ($m in [regex]::Matches($planPage.Html, '(?is)data-sid="(\d+)"[^>]*data-sg="([^"]+)"')) {
                $sid = $m.Groups[1].Value; $group = $m.Groups[2].Value; break
            }
        }
        if (-not $sid) { throw 'LK_PLAN_TAB_NOT_FOUND' }

        $ajaxHeaders = @{
            'X-Requested-With' = 'XMLHttpRequest'
            'Referer'          = ($script:LkBase + '/student/plan/')
        }
        $ajaxBody = @{
            component    = 'decanat_students'
            controller   = 'student_plan_view'
            student_id   = $sid
            study_group  = $group
        }
        $response = Invoke-WebRequest -Uri ($script:LkBase + '/ajax/') -Method Post -Body $ajaxBody -WebSession $session -UseBasicParsing -TimeoutSec 120 -Headers $ajaxHeaders
        $planHtml = [string]$response.Content

        if ($DebugDir) {
            try {
                New-Item -ItemType Directory -Force -Path $DebugDir | Out-Null
                [IO.File]::WriteAllText((Join-Path $DebugDir 'plan.html'), $planHtml, (New-Object Text.UTF8Encoding($false)))
            } catch { }
        }

        $attendance = Get-LkAttendanceData -Html $planHtml
        $grades = @(Get-LkGrades -Html $planHtml)

        # Weekly schedule from "Моё расписание" in the same LK session.
        $timetable = [ordered]@{
            configured = $false
            error      = ''
            url        = ($script:LkBase + '/timetable/')
            current    = @()
            next       = @()
        }
        try {
            $ttPage = Get-LkPage -Session $session -Url '/timetable/'
            $timetable.current = @(Get-LkTimetableEvents -Html $ttPage.Html)
            $timetable.configured = [bool]($timetable.current.Count -gt 0)
        } catch { }
        try {
            $nextWeek = [regex]::Match($ttPage.Html, '(?is)title\s*=\s*"следующая неделя"[^>]*data-week\s*=\s*"(\d+)"')
            if (-not $nextWeek.Success) {
                $nextWeek = [regex]::Match($ttPage.Html, '(?is)data-week\s*=\s*"(\d+)"[^>]*title\s*=\s*"следующая неделя"')
            }
            if ($nextWeek.Success) {
                # Week navigation is an AJAX widget, not a ?week= query param.
                $ajaxWeekHeaders = @{
                    'X-Requested-With' = 'XMLHttpRequest'
                    'Referer'          = ($script:LkBase + '/timetable/')
                }
                $weekResponse = Invoke-WebRequest -Uri ($script:LkBase + '/ajax/') -Method Post -Body @{
                    component  = 'profiles_timetable'
                    controller = 'widget_week'
                    week       = $nextWeek.Groups[1].Value
                } -WebSession $session -UseBasicParsing -TimeoutSec 120 -Headers $ajaxWeekHeaders
                $timetable.next = @(Get-LkTimetableEvents -Html ([string]$weekResponse.Content))
            }
        } catch {
            $timetable.error = 'LK_NEXT_WEEK_UNAVAILABLE'
        }

        return [ordered]@{
            configured     = $true
            error          = ''
            group          = $group
            url            = ($script:LkBase + '/student/plan/')
            overallPercent = $attendance.overallPercent
            plannedHours   = $attendance.plannedHours
            heldHours      = $attendance.heldHours
            missedPercent  = $attendance.missedPercent
            byCourse       = $attendance.byCourse
            grades         = $grades
            timetable      = $timetable
        }
    } catch {
        $message = $_.Exception.Message
        if ($credential) { $message = Protect-ErrorText -Text $message -Password $credential.Password }
        return [ordered]@{ configured = $true; error = $message; overallPercent = $null; byCourse = @(); grades = @(); timetable = $null }
    } finally {
        if ($credential) { $credential.Password = $null }
    }
}
