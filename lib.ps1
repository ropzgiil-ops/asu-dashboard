# Shared helpers for Gmail Homework Notifier.
# Keep this file ASCII-only so Windows PowerShell 5.1 reads it correctly.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Read-JsonFile {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        $Default
    )

    if (-not (Test-Path -LiteralPath $Path)) { return $Default }
    try {
        $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8
        if ([string]::IsNullOrWhiteSpace($raw)) { return $Default }
        $value = $raw | ConvertFrom-Json

        # OAuth state is short-lived and single-use in spirit. A stale pending
        # file must never be accepted by /auth/callback, even if it was left
        # behind by a cancelled or crashed flow.
        if ((Split-Path -Leaf $Path) -ieq 'oauth_pending.json') {
            $created = Get-FieldValue $value 'created'
            if (-not $created) { return $Default }
            $age = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - [long]$created
            if ($age -lt 0 -or $age -gt 600) { return $Default }
            if (-not (Get-FieldValue $value 'state') -or -not (Get-FieldValue $value 'verifier')) { return $Default }
        }

        return $value
    } catch {
        return $Default
    }
}

function Set-PrivateFileAcl {
    param([Parameter(Mandatory = $true)][string]$Path)

    # Deny inheritance and grant only the current user plus SYSTEM. Applied to
    # the temp file BEFORE any secret bytes are written.
    try {
        $ownerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $systemSid = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
        $acl = New-Object Security.AccessControl.FileSecurity
        $acl.SetAccessRuleProtection($true, $false)
        foreach ($sid in @($ownerSid, $systemSid)) {
            $rule = New-Object Security.AccessControl.FileSystemAccessRule(
                $sid,
                [Security.AccessControl.FileSystemRights]::FullControl,
                [Security.AccessControl.InheritanceFlags]::None,
                [Security.AccessControl.PropagationFlags]::None,
                [Security.AccessControl.AccessControlType]::Allow
            )
            $acl.AddAccessRule($rule)
        }
        [IO.File]::SetAccessControl($Path, $acl)
    } catch {
        throw 'ACL_APPLY_FAILED'
    }
}

function Write-JsonFileAtomic {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)]$Value
    )

    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }

    $leaf = Split-Path -Leaf $Path
    $sensitive = ($leaf -ieq 'token.json') -or ($leaf -ieq 'oauth_pending.json')
    $tmp = "$Path.tmp.$([guid]::NewGuid().ToString('N'))"
    $utf8NoBom = New-Object Text.UTF8Encoding($false)

    try {
        if ($sensitive) {
            # Create an empty, already-protected file first; secrets never hit
            # disk with inherited/loose permissions.
            [IO.File]::WriteAllText($tmp, '', $utf8NoBom)
            Set-PrivateFileAcl $tmp
        }
        $json = $Value | ConvertTo-Json -Depth 14
        [IO.File]::WriteAllText($tmp, $json, $utf8NoBom)
        if (Test-Path -LiteralPath $Path) { Remove-Item -LiteralPath $Path -Force }
        Move-Item -LiteralPath $tmp -Destination $Path -Force
    } catch {
        if (Test-Path -LiteralPath $tmp) {
            Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        }
        throw
    }
}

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

function ConvertTo-Base64Url {
    param([Parameter(Mandatory = $true)][byte[]]$Bytes)

    return ([Convert]::ToBase64String($Bytes)).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

function ConvertFrom-Base64Url {
    param([Parameter(Mandatory = $true)][string]$Text)

    try {
        $value = $Text.Replace('-', '+').Replace('_', '/')
        while (($value.Length % 4) -ne 0) { $value += '=' }
        $bytes = [Convert]::FromBase64String($value)
        return [Text.Encoding]::UTF8.GetString($bytes)
    } catch {
        # Malformed body data must not turn into an exception carrying raw
        # message content into status.json / logs.
        return ''
    }
}

function New-RandomToken {
    param([ValidateRange(1, 256)][int]$Length = 48)

    # PKCE verifier and OAuth state must be unpredictable. Get-Random is a
    # PRNG and is not suitable for security tokens; use the OS CSPRNG and
    # rejection sampling so there is no modulo bias.
    $chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~'
    $limit = 256 - (256 % $chars.Length)
    $one = New-Object byte[] 1
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $builder = New-Object Text.StringBuilder
        while ($builder.Length -lt $Length) {
            [void]$rng.GetBytes($one, 0, 1)
            $value = [int]$one[0]
            if ($value -ge $limit) { continue }
            [void]$builder.Append($chars[$value % $chars.Length])
        }
        return $builder.ToString()
    } finally {
        $rng.Dispose()
    }
}

function Get-OAuthClient {
    param([Parameter(Mandatory = $true)][string]$Root)

    $path = Join-Path $Root 'credentials.json'
    if (-not (Test-Path -LiteralPath $path)) { return $null }

    $json = Read-JsonFile $path $null
    if ($null -eq $json) { return $null }
    $installed = Get-FieldValue $json 'installed'
    if ($installed) { $client = $installed } else { $client = Get-FieldValue $json 'web' }
    if (-not $client) { return $null }

    $clientId = [string](Get-FieldValue $client 'client_id')
    if (-not $clientId) { return $null }

    # Never trust auth_uri/token_uri from a local JSON file: a modified
    # credentials.json must not turn the OAuth flow into an SSRF/exfiltration
    # channel. Pin both endpoints to Google's legacy OAuth endpoints.
    return [ordered]@{
        client_id     = $clientId
        client_secret = [string](Get-FieldValue $client 'client_secret')
        auth_uri      = 'https://accounts.google.com/o/oauth2/v2/auth'
        token_uri     = 'https://oauth2.googleapis.com/token'
    }
}

function Test-OAuthRedirectUri {
    param([Parameter(Mandatory = $true)][string]$Uri)

    # Only loopback http redirects are acceptable for an installed/desktop
    # OAuth client. Intended for callers that build /auth/callback URLs.
    if ($Uri -notmatch '^http://(?:localhost|127\.0\.0\.1):\d{2,5}/auth/callback$') { return $false }
    $port = [int]([regex]::Match($Uri, ':(\d{2,5})/').Groups[1].Value)
    return ($port -ge 1 -and $port -le 65535)
}

function Get-TokenPath {
    param([Parameter(Mandatory = $true)][string]$Root)
    return (Join-Path $Root 'token.json')
}

function Save-GmailToken {
    param(
        [Parameter(Mandatory = $true)][string]$Root,
        [Parameter(Mandatory = $true)]$Token
    )

    # An OAuth error body must never be persisted as if it were a token.
    if (Get-FieldValue $Token 'error') { throw 'TOKEN_RESPONSE_ERROR' }

    $path = Get-TokenPath $Root
    $old = Read-JsonFile $path $null
    $refresh = Get-FieldValue $Token 'refresh_token'
    if (-not $refresh -and $old) { $refresh = Get-FieldValue $old 'refresh_token' }
    $access = [string](Get-FieldValue $Token 'access_token')
    if (-not $access -and -not $refresh) { throw 'TOKEN_RESPONSE_INVALID' }

    $expiresIn = 3600
    $tokenExpiresIn = Get-FieldValue $Token 'expires_in'
    $parsedExpiresIn = 0
    if ($tokenExpiresIn -and [int]::TryParse([string]$tokenExpiresIn, [ref]$parsedExpiresIn)) {
        if ($parsedExpiresIn -gt 0 -and $parsedExpiresIn -le 86400) { $expiresIn = $parsedExpiresIn }
    }
    $expiresAt = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + $expiresIn

    $saved = [ordered]@{
        access_token  = $access
        refresh_token = [string]$refresh
        token_type    = [string](Get-FieldValue $Token 'token_type')
        scope         = [string](Get-FieldValue $Token 'scope')
        expires_at    = $expiresAt
    }

    # Write-JsonFileAtomic applies a restrictive ACL to token.json.
    Write-JsonFileAtomic $path $saved
    return $saved
}

function Get-GmailAccessToken {
    param([Parameter(Mandatory = $true)][string]$Root)

    $client = Get-OAuthClient $Root
    $tokenPath = Get-TokenPath $Root
    $token = Read-JsonFile $tokenPath $null

    if (-not $client) { throw 'CREDENTIALS_MISSING' }
    if (-not $token) { throw 'NOT_CONNECTED' }

    $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $accessToken = Get-FieldValue $token 'access_token'
    $expiresAt = Get-FieldValue $token 'expires_at'
    if ($accessToken -and $expiresAt -and ([long]$expiresAt -gt ($now + 60))) {
        return [string]$accessToken
    }

    $refreshToken = Get-FieldValue $token 'refresh_token'
    if (-not $refreshToken) { throw 'NO_REFRESH_TOKEN' }

    $body = @{
        client_id     = [string](Get-FieldValue $client 'client_id')
        client_secret = [string](Get-FieldValue $client 'client_secret')
        refresh_token = [string]$refreshToken
        grant_type    = 'refresh_token'
    }

    # token_uri is pinned by Get-OAuthClient; never send a refresh token to a
    # URL supplied by a local file. Throw a fixed code so raw HTTP error
    # bodies (which may echo secrets) never reach logs or /api/status.
    $tokenUri = Get-FieldValue $client 'token_uri'
    try {
        $response = Invoke-RestMethod -Method Post -Uri $tokenUri -Body $body `
            -ContentType 'application/x-www-form-urlencoded' -TimeoutSec 20
    } catch {
        throw 'TOKEN_REFRESH_FAILED'
    }

    try {
        $saved = Save-GmailToken $Root $response
    } catch {
        throw
    }
    $access = Get-FieldValue $saved 'access_token'
    if (-not $access) { throw 'TOKEN_REFRESH_FAILED' }
    return [string]$access
}

function Get-RetryDelaySeconds {
    param($Response, [int]$Attempt)

    $seconds = [int][Math]::Min(30, 2 * [Math]::Pow(2, $Attempt - 1))
    if ($null -ne $Response -and $Response.Headers) {
        $raw = $Response.Headers['Retry-After']
        if ($raw) {
            $parsed = 0
            if ([int]::TryParse([string]$raw, [ref]$parsed)) {
                $seconds = [int][Math]::Min(60, [Math]::Max(1, $parsed))
            }
        }
    }
    return $seconds
}

function Invoke-GmailApi {
    param(
        [Parameter(Mandatory = $true)][string]$Root,
        [string]$Method = 'Get',
        [Parameter(Mandatory = $true)][string]$ApiPath,
        [hashtable]$Query = @{},
        [ValidateRange(1, 10)][int]$MaxAttempts = 5
    )

    # Only allow relative Gmail REST paths. This blocks a hostile message id
    # or caller from rewriting the request target / injecting query strings.
    if ($ApiPath.StartsWith('/') -or $ApiPath -match '[\s\\?#:]' -or $ApiPath -match '(\.\.|//)') {
        throw 'GMAIL_INVALID_PATH'
    }

    $uri = "https://gmail.googleapis.com/gmail/v1/$ApiPath"
    if ($Query.Count -gt 0) {
        $pairs = foreach ($key in $Query.Keys) {
            "$([Uri]::EscapeDataString($key))=$([Uri]::EscapeDataString([string]$Query[$key]))"
        }
        $uri += '?' + ($pairs -join '&')
    }

    $accessToken = Get-GmailAccessToken $Root
    $headers = @{ Authorization = "Bearer $accessToken" }
    $tokenRefreshed = $false

    for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
        $response = $null
        try {
            return Invoke-RestMethod -Uri $uri -Method $Method -Headers $headers `
                -ContentType 'application/json' -TimeoutSec 30
        } catch {
            $status = 0
            $response = $_.Exception.Response
            if ($null -ne $response) {
                try { $status = [int]$response.StatusCode } catch { $status = 0 }
            }

            if ($status -eq 401 -and -not $tokenRefreshed) {
                $tokenRefreshed = $true
                $tokenPath = Get-TokenPath $Root
                $token = Read-JsonFile $tokenPath $null
                if ($token) {
                    $token.expires_at = 0
                    Write-JsonFileAtomic $tokenPath $token
                }
                $accessToken = Get-GmailAccessToken $Root
                $headers.Authorization = "Bearer $accessToken"
                continue
            }

            # 403 is usually permission denial or quota exhaustion, not a
            # transient fault. Retrying it only hammers the API and delays a
            # real fix, so fail fast with a sanitized status code.
            if ($status -eq 403) { throw 'GMAIL_FORBIDDEN' }

            $retryable = $status -in @(429, 500, 502, 503, 504)
            if (-not ($retryable -and $attempt -lt $MaxAttempts)) {
                if ($status -gt 0) { throw "GMAIL_HTTP_$status" }
                throw 'GMAIL_REQUEST_FAILED'
            }

            Start-Sleep -Seconds (Get-RetryDelaySeconds -Response $response -Attempt $attempt)
        }
    }

    throw 'GMAIL_REQUEST_FAILED'
}

function Get-GmailHeader {
    param($Headers, [Parameter(Mandatory = $true)][string]$Name)

    if (-not $Headers) { return '' }
    $header = $Headers | Where-Object { $_.name -ieq $Name } | Select-Object -First 1
    if ($header) { return [string]$header.value }
    return ''
}

function Get-GmailMessageText {
    param($Message)

    if (-not $Message -or -not $Message.payload) { return '' }

    $parts = New-Object 'System.Collections.Generic.List[object]'
    function Walk-GmailPart {
        param($Part)
        $childParts = Get-FieldValue $Part 'parts'
        if ($childParts) {
            foreach ($child in @($childParts)) { Walk-GmailPart $child }
        } else {
            [void]$parts.Add($Part)
        }
    }

    Walk-GmailPart $Message.payload

    $chunks = New-Object 'System.Collections.Generic.List[string]'
    foreach ($part in $parts) {
        $bodyPart = Get-FieldValue $part 'body'
        $bodyData = Get-FieldValue $bodyPart 'data'
        if (-not $bodyData) { continue }
        $decoded = ConvertFrom-Base64Url ([string]$bodyData)
        if ((Get-FieldValue $part 'mimeType') -like 'text/html*') {
            $decoded = [regex]::Replace($decoded, '<[^>]+>', ' ')
            $decoded = [Net.WebUtility]::HtmlDecode($decoded)
        }
        if (-not [string]::IsNullOrWhiteSpace($decoded)) { [void]$chunks.Add($decoded) }
    }

    return ($chunks -join "`n")
}

function Test-IsJunkMessage {
    param([Parameter(Mandatory = $true)][string]$Text)

    $patterns = @(
        'новый вход в ваш',
        'новый вход в уч[её]т',
        'new sign[- ]in',
        'подозрительн(?:ая|ый|ое) (?:активност|вход|операц)',
        'сброс пароля',
        'восстановление пароля',
        'reset your password',
        'security alert',
        'уведомление о безопасности',
        'оповещение системы безопасности',
        'обновление безопасности',
        'подтвердите (?:свой )?аккаунт',
        'кто-то вош[её]л',
        'доступ к вашему аккаунту',
        'аккаунт google восстановлен',
        'verification code',
        'код подтверждения',
        'обновите данные паспорта',
        'статус неактив',
        'стало дешевле',
        'личная подборка',
        'похожи на те, что вы искали',
        'похоже, вы это искали',
        'это идеально подходит',
        'всё в дело',
        'прихожая',
        'ванная',
        'рассчитайте осаго',
        'black friday',
        'premium vibe',
        'free month of chatgpt',
        'who wants a ps5',
        'конфиг',
        'если нужно больше места',
        'subprocessors',
        'would you catch a 2 minute outage',
        # --- marketplace / social / ads (subject-level noise) ---
        'личн(?:ое|ые) сообщени',
        'пришли новые сообщени',
        'пришло новое сообщени',
        'сообщество.{0,80}прислало',
        'цен[аы]|снизил|стали ниже|скидк|акци[яи]|промокод',
        'объявлен(?:ие|ия)|авито|kwork|топовые заказы',
        'зовём посмотреть|откладывали',
        'помещения как вы искали',
        'вы искали|вы смотрели|рекомендации для вас|подборк',
        'популярно|похожее жильё|жиль[ьё]|аренд|квартир',
        'подарк|бонус','услуги, которые',
        'успейте связаться','готовы\?',
        'реакционные картинки','бургер','чат ?gpt|chatgpt',
        'патч для пользователя','перезагрузка за час',
        'о деньгах','проверьте свою почту',
        'новые задания недели','специально для вас',
        'с хорошими отзывами','новая цель',
        'государственной услуги',
        'электронный чек|чек по заказу',
        'тогда вам.{0,30}к нам|четвертные оценки',
        'твой блог|топблог',
        'я\s*—\s*профессионал',
        # user confirmed this is not their group
        '8\.228з?-?5'
    )

    foreach ($pattern in $patterns) {
        if ($Text -match $pattern) { return $true }
    }
    return $false
}

function Test-IsImportantMessage {
    param(
        [Parameter(Mandatory = $true)][string]$Text,
        [string]$Header = ''
    )

    # Academic relevance is decided from the SUBJECT/SNIPPET, not from the full
    # body: adverts often contain words like "задание" in their footer, and a
    # full-body scan used to mark every second marketplace email as homework.
    $signals = @(
        'показать в контексте', 'show in context',
        'срок сдачи', 'дедлайн', 'deadline', 'просрочено',
        'задани', 'домашн', 'практик', 'лаборатор', 'тест', 'quiz',
        'лекц', 'экзамен', 'зач[её]т', 'зачтен', 'контрольн', 'эссе',
        'отзыв', 'feedback', 'оценк', 'проверен', 'балл',
        'по курсу', 'в курсе', 'дисциплин', 'вебинар', 'модуль', 'учебн', 'материал',
        'напоминани', 'новое содержимое курса',
        'форумы', 'занятие', 'дистант', 'мудле',
        'самостоятельн(?:ая|ое|ые)?\s+работ', 'практическое\s+задание',
        'д\.?к\.?б', 'делО', '\bОРГ\b', 'математика', 'english\s+course',
        '5\.601', '5\.606', '5\.607', '8\.228', '3\.504', '4\.501',
        'digital.коммуникац', 'цифров', 'цифрАтест',
        'элективная дисциплина', 'физическая культура',
        'проектный\s+менеджмент', 'мировая\s+экономика',
        'основы\s+российской\s+государственности',
        'бухгалтерск', 'управленческ(?:ий|ого)?\s+уч[её]т', 'статистик', 'экономик',
        'деловое\s+общение', 'риторик', 'истори[яи]\s+росси',
        'промежуточная аттестация', 'досрочная сдача', 'пересдача',
        'финзачёт', 'групп[аы ]', 'студент', 'преподавател',
        'отправили свой ответ'
    )

    $scope = if ($Header) { $Header } else { $Text }
    foreach ($signal in $signals) {
        if ($scope -match $signal) { return $true }
    }
    # Very strong body-only signals: academic reminders with a vague subject.
    foreach ($strong in @('показать в контексте', 'show in context', 'срок сдачи:', 'deadline:')) {
        if ($Text -match $strong) { return $true }
    }
    return $false
}

function Test-HomeworkMatch {
    param([Parameter(Mandatory = $true)][string]$Text)

    $numberPattern = '(?<!\d)2[.,\s\-]?510[.,\s\-]?2(?!\d)'
    $match = [regex]::Match($Text, $numberPattern)
    if ($match.Success) { return $match.Value }
    if (Test-IsImportantMessage -Text $Text) { return 'учебное сообщение' }
    return $false
}

function Get-MessageKind {
    param(
        [Parameter(Mandatory = $true)][string]$Subject,
        [string]$Context = ''
    )

    $text = "$Subject`n$Context"
    if ($text -match 'срок сдачи|дедлайн|deadline|просрочено') { return 'deadline' }
    if ($text -match 'отзыв|feedback|проверен|зачтен') { return 'feedback' }
    if ($text -match 'новое содержимое курса') { return 'course' }
    if ($text -match 'экзамен') { return 'exam' }
    if ($text -match 'зач[её]т') { return 'pass' }
    if ($text -match 'тест|quiz|цифрАтест') { return 'test' }
    if ($text -match 'лекц|лекцию') { return 'lecture' }
    if ($text -match 'практик|лаборатор|занятие') { return 'practice' }
    if ($text -match 'задани|домашн|эссе|самостоятельн') { return 'homework' }
    if ($text -match 'объявлен') { return 'news' }
    return 'other'
}

function Get-TaskTitle {
    param([Parameter(Mandatory = $true)][string]$Subject)

    $title = [Net.WebUtility]::HtmlDecode([string]$Subject).Trim()
    $title = [regex]::Replace($title, '^\s*(?:Re|FW|Fwd)\s*:\s*', '', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
    $quoted = [regex]::Match($title, '«([^»]+)»')

    if ($quoted.Success -and $title -match 'отзыв|ответ на задание') {
        return $quoted.Groups[1].Value.Trim()
    }

    $prefixMatch = [regex]::Match($title, '^\s*([^:]{2,80}?)\s*:\s+(.+)$')
    if ($prefixMatch.Success -and $prefixMatch.Groups[1].Value -match 'Д\.?К\.?Б|ДелО|ОРГ|Математика|English|Digital|Элективная|Физическая|Политика|Проектный|Мировая|Основы|Бухгалтер|Статистик|Экономик|Деловое|5\.60[167]|8\.228|3\.504|4\.501') {
        $title = $prefixMatch.Groups[2].Value.Trim()
    }

    $title = [regex]::Replace($title, '^\s*(?:просрочено|срок сдачи|дедлайн|новое содержимое курса|новый отзыв для задания|вы отправили свой ответ на задание)\s*[:\-]?\s*', '', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
    $title = [regex]::Replace($title, '^\s*пользователь\s+\S+\s+\S+\s+дал отзыв на ваш ответ на задание\s*', '', [Text.RegularExpressions.RegexOptions]::IgnoreCase)

    $colon = $title.IndexOf(':')
    if ($colon -gt 0) { $title = $title.Substring(0, $colon) }

    $title = [regex]::Replace($title, '\s+для\s+(?:групп?\s*)?\d.*$', '', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
    $title = [regex]::Replace($title, '\s+для\s+групп.*$', '', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
    $title = [regex]::Replace($title, '\s+гр\..*$', '', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
    $title = [regex]::Replace($title, '\s+Срок сдачи\s*-\s*\d{1,2}\s+\p{L}+.*$', '', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
    $title = [regex]::Replace($title, '\s*\(\s*до\s+\d{1,2}:\d{2}\s*\).*$', '', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
    $title = [regex]::Replace($title, '\s*-\s*\d{1,2}[.\-/]\d{1,2}[.\-/]\d{4}.*$', '', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
    $title = [regex]::Replace($title, '\s*/\s*\d{1,2}[.\-/]\d{1,2}[.\-/]\d{4}.*$', '', [Text.RegularExpressions.RegexOptions]::IgnoreCase)
    $title = $title.Trim().Trim([char[]]@(' ', '.', '-', ',', ':', '«', '»'))

    if (-not $title) {
        if ($quoted.Success) { $title = $quoted.Groups[1].Value.Trim() } else { $title = [string]$Subject }
    }
    if ($title.Length -gt 120) { $title = $title.Substring(0, 117) + '…' }
    return $title
}

function Get-CourseName {
    param([string]$Text)

    if (-not $Text) { return '' }
    $clean = [Net.WebUtility]::HtmlDecode([string]$Text)
    $opts = [Text.RegularExpressions.RegexOptions]::IgnoreCase

    $m = [regex]::Match($clean, 'по курсу\s+([^.,;\r\n]{3,80})', $opts)
    if ($m.Success) { return $m.Groups[1].Value.Trim() }
    $m = [regex]::Match($clean, 'в курсе\s+([^.,;\r\n]{3,80})', $opts)
    if ($m.Success) { return $m.Groups[1].Value.Trim() }
    $m = [regex]::Match($clean, '^\s*([^»\r\n]{3,80}?)\s*»\s*(?:Форумы|Задание)', $opts)
    if ($m.Success) { return $m.Groups[1].Value.Trim() }
    $m = [regex]::Match($clean, '^\s*([^>\r\n-]{3,80}?)\s*->')
    if ($m.Success) { return $m.Groups[1].Value.Trim() }
    $m = [regex]::Match($clean, '^\s*(Д\.?К\.?Б_?\d*|ДелО|ОРГ|Математика(?:_вЭиУ)?|English Course|Digital[–-]коммуникации[^:]*|Элективная дисциплина[^:]*|Физическая культура[^:]*|Проектный менеджмент|Мировая экономика[^:]*|Основы российской государственности|Бухгалтерский управленческий учет|Статистика|Экономика|5\.60[167]\S*|8\.228\S*|3\.504\S*|4\.501\S*)\s*:', $opts)
    if ($m.Success) { return $m.Groups[1].Value.Trim() }
    return ''
}

function Get-DeadlineInfo {
    param(
        [string]$Text,
        [string]$ReferenceDate = ''
    )

    $empty = [ordered]@{ hasDeadline = $false; deadline = [long]0; deadlineText = '' }
    if (-not $Text) { return $empty }
    if ($Text -notmatch 'срок сдачи|дедлайн|deadline|просрочено|сдать до') { return $empty }

    $months = @{
        'января' = 1; 'февраля' = 2; 'марта' = 3; 'апреля' = 4; 'мая' = 5; 'июня' = 6
        'июля' = 7; 'августа' = 8; 'сентября' = 9; 'октября' = 10; 'ноября' = 11; 'декабря' = 12
    }
    $monthNames = ($months.Keys | Sort-Object) -join '|'

    $refYear = [DateTime]::Now.Year
    if ($ReferenceDate) {
        $cleanRef = [regex]::Replace([string]$ReferenceDate, '^\s*\p{L}+,\s*', '')
        $parsedRef = [DateTime]::MinValue
        $ok = [DateTime]::TryParse(
            $cleanRef,
            [Globalization.CultureInfo]::InvariantCulture,
            [Globalization.DateTimeStyles]::AllowWhiteSpaces,
            [ref]$parsedRef
        )
        if ($ok -and $parsedRef.Year -ge 2000) { $refYear = $parsedRef.Year }
    }

    $opts = [Text.RegularExpressions.RegexOptions]::IgnoreCase
    $fullWord = '(?<!\d)(\d{1,2})\s+(' + $monthNames + ')\s+(\d{4})(?:[,\s]+(\d{1,2})[:.](\d{2}))?'
    $fullNum = '(?<!\d)(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})(?:[,\s]+(\d{1,2})[:.](\d{2}))?'
    $shortWord = '(?<!\d)(\d{1,2})\s+(' + $monthNames + ')\b(?!\s+\d{4})(?:[,\s]+(\d{1,2})[:.](\d{2}))?'
    $shortNum = '(?<!\d)(\d{1,2})[.\-/](\d{1,2})(?![\d.\-/])(?:[,\s]+(\d{1,2})[:.](\d{2}))?'

    $day = 0; $month = 0; $year = 0; $hour = 23; $minute = 59; $label = ''

    $m = [regex]::Match($Text, $fullWord, $opts)
    if ($m.Success) {
        $day = [int]$m.Groups[1].Value
        $monthName = $m.Groups[2].Value.ToLowerInvariant()
        $month = [int]$months[$monthName]
        $year = [int]$m.Groups[3].Value
        $label = '{0} {1} {2}' -f $day, $monthName, $year
    } else {
        $m = [regex]::Match($Text, $fullNum, $opts)
        if ($m.Success) {
            $day = [int]$m.Groups[1].Value
            $month = [int]$m.Groups[2].Value
            $year = [int]$m.Groups[3].Value
            $label = '{0:00}.{1:00}.{2}' -f $day, $month, $year
        }
    }

    if (-not $day) {
        $m = [regex]::Match($Text, $shortWord, $opts)
        if ($m.Success) {
            $day = [int]$m.Groups[1].Value
            $monthName = $m.Groups[2].Value.ToLowerInvariant()
            $month = [int]$months[$monthName]
            $year = $refYear
            $label = '{0} {1} {2}' -f $day, $monthName, $year
            if ($m.Groups[3].Success) { $hour = [int]$m.Groups[3].Value; $minute = [int]$m.Groups[4].Value }
        }
    }
    if (-not $day) {
        $m = [regex]::Match($Text, $shortNum, $opts)
        if ($m.Success) {
            $day = [int]$m.Groups[1].Value
            $month = [int]$m.Groups[2].Value
            $year = $refYear
            $label = '{0:00}.{1:00}.{2}' -f $day, $month, $year
            if ($m.Groups[3].Success) { $hour = [int]$m.Groups[3].Value; $minute = [int]$m.Groups[4].Value }
        }
    }
    if (-not $day) { return $empty }

    if ($hour -eq 23 -and $minute -eq 59) {
        $timeMatch = [regex]::Match($Text, '(?:до|к)\s+(\d{1,2})[:.](\d{2})', $opts)
        if ($timeMatch.Success) {
            $hour = [int]$timeMatch.Groups[1].Value
            $minute = [int]$timeMatch.Groups[2].Value
        }
    }

    try {
        if ($hour -gt 23) { $hour = 23 }
        if ($minute -gt 59) { $minute = 59 }
        $date = [DateTime]::new($year, $month, $day, $hour, $minute, 0, [DateTimeKind]::Local)
        $epoch = [DateTimeOffset]::new($date).ToUnixTimeSeconds()
    } catch {
        return $empty
    }

    return [ordered]@{
        hasDeadline = $true
        deadline = [long]$epoch
        deadlineText = ('{0}, {1:00}:{2:00}' -f $label, $hour, $minute)
    }
}

function Get-MessageInsight {
    param(
        [Parameter(Mandatory = $true)][string]$Subject,
        [string]$Snippet,
        [string]$Body,
        [string]$MessageDate = ''
    )

    $all = "$Subject`n$Snippet`n$Body"
    $header = "$Subject`n$Snippet"
    $junk = Test-IsJunkMessage -Text $header
    $important = (-not $junk) -and (Test-IsImportantMessage -Text $all -Header $header)
    $deadline = Get-DeadlineInfo -Text $all -ReferenceDate $MessageDate
    $kind = Get-MessageKind -Subject $Subject -Context "$Snippet`n$Body"

    return [ordered]@{
        junk = [bool]$junk
        important = [bool]$important
        kind = [string]$kind
        title = Get-TaskTitle -Subject $Subject
        course = Get-CourseName -Text "$Subject`n$Snippet`n$Body"
        hasDeadline = [bool]$deadline.hasDeadline
        deadline = [long]$deadline.deadline
        deadlineText = [string]$deadline.deadlineText
        showInContext = [bool]($all -match 'показать в контексте|show in context')
    }
}
