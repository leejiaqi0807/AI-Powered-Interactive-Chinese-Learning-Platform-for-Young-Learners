[CmdletBinding()]
param([ValidateSet('Setup','Status','Check','Launch')][string]$Mode = 'Setup')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$store=Join-Path $PSScriptRoot 'credentials\services.dpapi'
$utf8=New-Object Text.UTF8Encoding($false)
$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
$entropy=$utf8.GetBytes('MandarinSpark/services/v1')
$providers = @('openai','anthropic')
$models = @('gpt-5.6-luna','claude-opus-5-5')
$hosts = @('smtp.gmail.com','smtp.qq.com','smtp.163.com','')
$ports = @(587,465,465,587)
$origin = 'http://127.0.0.1:5175'

function Read-ServiceOptions {
    if (-not [IO.File]::Exists($store)) {return @{}}
    $bytes=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($store),$entropy,$scope)
    try {
        $saved=ConvertFrom-Json -InputObject ($utf8.GetString($bytes)) -ErrorAction Stop
        $options=@{}
        foreach ($prop in $saved.PSObject.Properties) { $options[$prop.Name]=[string]$prop.Value }
        return $options
    } finally { [Array]::Clear($bytes,0,$bytes.Length) }
}
function Save-ServiceOptions([hashtable]$values) {
    $clear=$utf8.GetBytes((ConvertTo-Json -InputObject $values -Compress))
    try { $encrypted=[Security.Cryptography.ProtectedData]::Protect($clear,$entropy,$scope) }
    finally { [Array]::Clear($clear,0,$clear.Length) }
    $tmp=$store+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
    [IO.File]::WriteAllBytes($tmp,$encrypted)
    if ([IO.File]::Exists($store)) { [IO.File]::Replace($tmp,$store,[System.Management.Automation.Language.NullString]::Value) }
    else { [IO.File]::Move($tmp,$store) }
}
function Get-ServiceStatus([hashtable]$values) {
    [ordered]@{
        ai = [bool]$values.AI_API_KEY
        speech = [bool]($values.TENCENT_SOE_APP_ID -and $values.TENCENT_SOE_SECRET_ID -and $values.TENCENT_SOE_SECRET_KEY)
        video = [bool]$values.TAVUS_DEPLOYMENT_ID
        email = [bool]($values.SMTP_ENABLED -eq 'true' -and $values.SMTP_PASSWORD)
    }
}
if ($Mode -eq 'Launch') {
    # Only exchange data with the launcher's private pipes. Never print credentials in an interactive shell.
    if (-not [Console]::IsInputRedirected -or -not [Console]::IsOutputRedirected) {exit 3}
    try {
        if ([Console]::ReadLine() -ne 'mandarinspark-local-backend') {exit 3}
        $v=Read-ServiceOptions
        $v.FRONTEND_BASE_URL=$origin
        $v.AI_FFMPEG_PATH=(Get-Command ffmpeg.exe -CommandType Application | Select-Object -First 1).Source
        $json=ConvertTo-Json -InputObject $v -Compress
        [Console]::OutputEncoding=$utf8
        [Console]::Write($json)
    } catch {exit 4}
    exit 0
}
if ($Mode -eq 'Status') {
    try { Get-ServiceStatus (Read-ServiceOptions) | ConvertTo-Json -Compress }
    catch {Write-Output 'Unable to read local service settings.';exit 1}
    exit 0
}

Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase
[xml]$markup=@'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="MandarinSpark   ·   本机服务设置" Width="825" Height="694" MinWidth="725" MinHeight="440"
        WindowStartupLocation="CenterScreen" FontFamily="Microsoft YaHei UI" FontSize="13" Background="#F5F7F9" Foreground="#18344A">
  <Window.Resources>
    <Style TargetType="TextBlock"><Setter Property="TextWrapping" Value="Wrap"/><Setter Property="VerticalAlignment" Value="Center"/></Style>
    <Style x:Key="head" TargetType="TextBlock"><Setter Property="FontSize" Value="16"/><Setter Property="FontWeight" Value="SemiBold"/><Setter Property="Foreground" Value="#173D54"/><Setter Property="Margin" Value="0,0,0,5"/></Style>
    <Style x:Key="note" TargetType="TextBlock" BasedOn="{StaticResource {x:Type TextBlock}}"><Setter Property="FontSize" Value="12"/><Setter Property="Foreground" Value="#486174"/><Setter Property="Margin" Value="0,2,0,4"/></Style>
    <Style TargetType="TextBox"><Setter Property="Height" Value="31"/><Setter Property="Padding" Value="7,0"/><Setter Property="VerticalContentAlignment" Value="Center"/><Setter Property="BorderBrush" Value="#B7C8D1"/><Setter Property="Margin" Value="0,4,0,4"/></Style>
    <Style TargetType="PasswordBox"><Setter Property="Height" Value="31"/><Setter Property="Padding" Value="7,0"/><Setter Property="VerticalContentAlignment" Value="Center"/><Setter Property="BorderBrush" Value="#B7C8D1"/><Setter Property="Margin" Value="0,4,0,4"/></Style>
    <Style TargetType="ComboBox"><Setter Property="Height" Value="31"/><Setter Property="Padding" Value="7,0"/><Setter Property="VerticalContentAlignment" Value="Center"/><Setter Property="Margin" Value="0,4,0,4"/></Style>
    <Style TargetType="Border" x:Key="panel"><Setter Property="Background" Value="White"/><Setter Property="CornerRadius" Value="9"/><Setter Property="BorderBrush" Value="#DFE7EC"/><Setter Property="BorderThickness" Value="1"/><Setter Property="Padding" Value="17,12"/><Setter Property="Margin" Value="0,0,0,10"/></Style>
  </Window.Resources>
  <DockPanel Margin="22,16">
    <StackPanel DockPanel.Dock="Top" Margin="0,0,0,9">
      <TextBlock Text="MandarinSpark   /   本机服务设置" FontWeight="SemiBold" FontSize="21"/>
      <TextBlock Style="{StaticResource note}" Text="可分批填写。密钥用当前 Windows 账户加密保存，只有本机启动的后端读取。留空的服务保持未配置。"/>
    </StackPanel>
    <DockPanel DockPanel.Dock="Bottom" LastChildFill="True" Margin="0,8,0,0">
      <Button x:Name="Save" Content="保存并应用" DockPanel.Dock="Right" Width="118" Height="37" Background="#156F63" Foreground="White" BorderThickness="0" FontWeight="SemiBold" IsDefault="False"/>
      <Button x:Name="Cancel" Content="关闭" DockPanel.Dock="Right" Width="70" Height="37" Margin="0,0,10,0" IsCancel="True"/>
      <TextBlock x:Name="Info" Foreground="#385667" Text="保存后将重启本机后端。请先保存网页上未提交的内容。"/>
    </DockPanel>
    <ScrollViewer VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled">
      <StackPanel Margin="0,0,6,0">
        <Border Style="{StaticResource panel}">
          <StackPanel>
            <TextBlock Style="{StaticResource head}" Text="01    AI 对话、出题与手写识别"/>
            <Grid>
              <Grid.ColumnDefinitions><ColumnDefinition Width="78"/><ColumnDefinition Width="152"/><ColumnDefinition Width="70"/><ColumnDefinition/></Grid.ColumnDefinitions>
              <TextBlock Text="服务商"/><ComboBox Grid.Column="1" x:Name="Provider"><ComboBoxItem Content="OpenAI"/><ComboBoxItem Content="Anthropic"/></ComboBox>
              <TextBlock Text="模型" Margin="19,0,0,0" Grid.Column="2"/><TextBox Grid.Column="3" x:Name="Model" MaxLength="120"/>
            </Grid>
            <DockPanel><TextBlock Text="API Key" Width="78"/><PasswordBox x:Name="Key" MaxLength="512"/></DockPanel>
          </StackPanel>
        </Border>
        <Border Style="{StaticResource panel}">
          <StackPanel>
            <TextBlock Style="{StaticResource head}" Text="02    腾讯云 · 智聆口语评测（新版）"/>
            <TextBlock Style="{StaticResource note}" Text="请先开通普通话评测，填写同一腾讯云账号的数字 AppID 及有评测权限的 CAM 密钥。"/>
            <Grid>
              <Grid.ColumnDefinitions><ColumnDefinition Width="78"/><ColumnDefinition Width="152"/><ColumnDefinition Width="85"/><ColumnDefinition/></Grid.ColumnDefinitions>
              <TextBlock Text="AppID"/><TextBox Grid.Column="1" x:Name="AppId" MaxLength="28"/>
              <TextBlock Text="SecretId" Margin="19,0,0,0" Grid.Column="2"/><PasswordBox Grid.Column="3" x:Name="SecretId" MaxLength="255"/>
            </Grid>
            <DockPanel><TextBlock Text="SecretKey" Width="78"/><PasswordBox x:Name="SecretKey" MaxLength="512"/></DockPanel>
          </StackPanel>
        </Border>
        <Border Style="{StaticResource panel}">
          <StackPanel>
            <TextBlock Style="{StaticResource head}" Text="03    Tavus Embed · 实时视频"/>
            <TextBlock Style="{StaticResource note}" Text="只填公开部署 ID，切勿填 API 密钥。请在 Tavus 允许 http://127.0.0.1:5175 访问。"/>
            <DockPanel><TextBlock Text="Deployment ID" Width="115"/><TextBox x:Name="Deployment" MaxLength="150"/></DockPanel>
          </StackPanel>
        </Border>
        <Border Style="{StaticResource panel}">
          <StackPanel>
            <TextBlock Style="{StaticResource head}" Text="04    SMTP · 发件邮箱"/>
            <Grid>
              <Grid.ColumnDefinitions><ColumnDefinition Width="78"/><ColumnDefinition Width="152"/><ColumnDefinition Width="88"/><ColumnDefinition/></Grid.ColumnDefinitions>
              <TextBlock Text="服务商"/><ComboBox Grid.Column="1" x:Name="MailService"><ComboBoxItem Content="Gmail / Workspace"/><ComboBoxItem Content="QQ 邮箱"/><ComboBoxItem Content="163 邮箱"/><ComboBoxItem Content="其他 SMTP"/></ComboBox>
              <TextBlock Grid.Column="2" Margin="16,0,0,0" Text="发件地址"/><TextBox Grid.Column="3" x:Name="Sender" MaxLength="254"/>
            </Grid>
            <StackPanel x:Name="CustomSmtp" Visibility="Collapsed">
              <Grid>
                <Grid.ColumnDefinitions><ColumnDefinition Width="78"/><ColumnDefinition/><ColumnDefinition Width="55"/><ColumnDefinition Width="70"/><ColumnDefinition Width="130"/></Grid.ColumnDefinitions>
                <TextBlock Text="服务器"/><TextBox Grid.Column="1" x:Name="SmtpHost" MaxLength="253"/>
                <TextBlock Grid.Column="2" Margin="12,0,0,0" Text="端口"/><TextBox Grid.Column="3" x:Name="Port" MaxLength="5"/>
                <ComboBox Grid.Column="4" Margin="12,4,0,4" x:Name="Transport"><ComboBoxItem Content="STARTTLS"/><ComboBoxItem Content="TLS / SSL"/></ComboBox>
              </Grid>
              <DockPanel><TextBlock Text="用户名" Width="78"/><TextBox x:Name="Login" ToolTip="留空时使用发件地址" MaxLength="256"/></DockPanel>
            </StackPanel>
            <DockPanel><TextBlock Text="授权码" Width="78"/><PasswordBox x:Name="MailKey" MaxLength="512"/></DockPanel>
            <TextBlock Style="{StaticResource note}" Text="Gmail 使用 16 位应用专用密码。其他邮箱使用 SMTP 授权码或专用凭据。请勿输入邮箱登录密码。"/>
          </StackPanel>
        </Border>
      </StackPanel>
    </ScrollViewer>
  </DockPanel>
</Window>
'@
$window=[Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $markup))
$window.MaxHeight=[Math]::Max(440,[Windows.SystemParameters]::WorkArea.Height-20)
$box=@{}
foreach ($field in 'Provider','Model','Key','AppId','SecretId','SecretKey','Deployment','MailService','Sender','MailKey','CustomSmtp','SmtpHost','Login','Port','Transport','Save','Info','Cancel') {
    $box[$field]=$window.FindName($field)
    if ($null -eq $box[$field]) {throw 'Missing form control'}
}

function Read-InputValues {
    $v=@{}
    $key=$box.Key.Password.Trim()
    if ($key) {
        if ($key -cnotmatch '^[!-~]{1,400}$' -or $key.Contains('$'+'{')) {throw '请检查 AI 密钥，不能包含空格或换行。'}
        $i=$box.Provider.SelectedIndex
        if ($key.StartsWith('sk-ant-admin')) {throw '请使用 Claude 工作区的 Developer API Key。'}
        if (($i -eq 0 -and $key.StartsWith('sk-ant-')) -or ($i -eq 1 -and $key.StartsWith('sk-proj-'))) {throw 'AI 密钥与所选服务商不符。'}
        $model=$box.Model.Text.Trim()
        if (-not $model) {$model=$models[$i]}
        if ($model -cnotmatch '^[a-zA-Z0-9_.:-]{1,120}$') {throw '请输入正确的模型名称。'}
        $v.AI_PROVIDER=$providers[$i]
        $v.AI_MODEL_NAME=$model
        $v.AI_API_KEY=$key
        $v.AI_API_BASE_URL=@('https://api.openai.com/v1','https://api.anthropic.com')[$i]
    }
    $id=$box.SecretId.Password.Trim()
    $secret=$box.SecretKey.Password.Trim()
    $app=$box.AppId.Text.Trim()
    if ($id -or $secret -or $app) {
        if ($app -cnotmatch '^[0-9]{1,20}$' -or $id -cnotmatch '^[!-~]{1,200}$' -or $secret -cnotmatch '^[!-~]{1,400}$' -or $id.Contains('$'+'{') -or $secret.Contains('$'+'{')) {
            throw '请填写完整的腾讯云数字 AppID、SecretId 和 SecretKey。'
        }
        $v.TENCENT_SOE_APP_ID=$app
        $v.TENCENT_SOE_SECRET_ID=$id
        $v.TENCENT_SOE_SECRET_KEY=$secret
    }
    $video=$box.Deployment.Text.Trim()
    if ($video) {
        if ($video -cnotmatch '^[A-Za-z0-9_-]{1,100}$' -or $video -match '^(sk-|AKID|YOUR_DEPLOYMENT_ID$|tavus[_-]api[_-]key)') {
            throw '请只填 Tavus 的公开 Deployment ID，不能填写密钥、链接或整段代码。'
        }
        $v.TAVUS_DEPLOYMENT_ID=$video
    }
    $from=$box.Sender.Text.Trim()
    $pass=$box.MailKey.Password
    $i=$box.MailService.SelectedIndex
    if ($from -or $pass -or ($i -eq 3 -and $box.Login.Text.Trim())) {
        try {$addr=New-Object Net.Mail.MailAddress $from} catch {throw '请填写正确的发件邮箱。'}
        if ($addr.Address -ne $from -or $from -notmatch '^[!-~]+@[^@\s]+\.[^@\s]+$' -or $from.Contains('$'+'{')) {throw '请检查发件地址，不能包含昵称或空格。'}
        if ($i -eq 0) {
            $pass=$pass -replace '\s',''
            if ($pass -cnotmatch '^[a-zA-Z0-9]{16}$') {throw 'Gmail 需要 16 位应用专用密码。'}
        } elseif ($i -ne 3) { $pass=$pass.Trim() }
        if ([string]::IsNullOrWhiteSpace($pass) -or $pass -match '[\x00-\x1F\x7F]' -or $pass.Contains('$'+'{')) {throw '请填写有效的 SMTP 授权码。'}
        $server=$hosts[$i]
        $port=$ports[$i]
        $login=$from
        $protocol=if ($port -eq 465) {'smtps'} else {'smtp'}
        if ($i -eq 3) {
            $server=$box.SmtpHost.Text.Trim().ToLowerInvariant()
            if ([Uri]::CheckHostName($server) -ne [UriHostNameType]::Dns -or $server -notmatch '^[a-z0-9.-]+\.[a-z0-9-]+$') {throw 'SMTP 服务器请填写域名，不含协议或端口。'}
            if (-not [int]::TryParse($box.Port.Text,[ref]$port) -or $port -lt 1 -or $port -gt 65535) {throw 'SMTP 端口范围为 1 到 65535。'}
            if ($box.Login.Text.Trim()) { $login=$box.Login.Text.Trim() }
            if ($login -match '[\x00-\x1F\x7F]' -or $login.Contains('$'+'{')) {throw '请检查 SMTP 用户名。'}
            $protocol=@('smtp','smtps')[$box.Transport.SelectedIndex]
        }
        $v.SMTP_ENABLED='true'
        $v.SMTP_HOST=$server
        $v.SMTP_PORT=[string]$port
        $v.SMTP_PROTOCOL=$protocol
        $v.SMTP_USERNAME=$login
        $v.SMTP_PASSWORD=$pass
        $v.SMTP_FROM=$from
    }
    return $v
}

function Show-InputValues([hashtable]$v) {
    $providerIndex=if ($v.AI_PROVIDER -eq 'openai') {0} else {1}
    $box.Provider.SelectedIndex=$providerIndex
    $box.Model.Text=if ($v.AI_MODEL_NAME) {$v.AI_MODEL_NAME} else {$models[$providerIndex]}
    $box.Key.Password=[string]$v.AI_API_KEY
    $box.AppId.Text=[string]$v.TENCENT_SOE_APP_ID
    $box.SecretId.Password=[string]$v.TENCENT_SOE_SECRET_ID
    $box.SecretKey.Password=[string]$v.TENCENT_SOE_SECRET_KEY
    $box.Deployment.Text=[string]$v.TAVUS_DEPLOYMENT_ID
    $mailIndex=0
    if ($v.SMTP_HOST) {
        $mailIndex=[array]::IndexOf($hosts,$v.SMTP_HOST)
        if ($mailIndex -lt 0 -or [int]$v.SMTP_PORT -ne $ports[$mailIndex] -or $v.SMTP_USERNAME -ne $v.SMTP_FROM -or ($v.SMTP_PROTOCOL -eq 'smtps') -ne ($v.SMTP_PORT -eq '465')) { $mailIndex=3 }
    }
    $box.MailService.SelectedIndex=$mailIndex
    $box.Sender.Text=[string]$v.SMTP_FROM
    $box.SmtpHost.Text=if ($mailIndex -eq 3) {$v.SMTP_HOST} else {''}
    $box.Port.Text=if ($mailIndex -eq 3) {$v.SMTP_PORT} else {'587'}
    $box.Transport.SelectedIndex=if ($mailIndex -eq 3 -and $v.SMTP_PROTOCOL -eq 'smtps') {1} else {0}
    $box.Login.Text=if ($mailIndex -eq 3) {$v.SMTP_USERNAME} else {''}
    $box.MailKey.Password=[string]$v.SMTP_PASSWORD
}
$box.Provider.Add_SelectionChanged({
    $box.Model.Text=$models[$box.Provider.SelectedIndex]
    $box.Key.Clear()
})
$box.MailService.Add_SelectionChanged({
    $box.CustomSmtp.Visibility=if ($box.MailService.SelectedIndex -eq 3) {'Visible'} else {'Collapsed'}
    $box.MailKey.Clear()
})
$box.SmtpHost.Add_TextChanged({ $box.MailKey.Clear() })
$box.Cancel.Add_Click({ $window.Close() })

if ($Mode -eq 'Check') {
    Show-InputValues @{}
    if ((Read-InputValues).Count -ne 0) {throw 'An empty form must not turn on any service.'}
    $box.AppId.Text='12345'
    $invalid=$false
    try {$null=Read-InputValues} catch {$invalid=$true}
    if (-not $invalid) {throw 'Incomplete Tencent credentials accepted.'}
    $box.SecretId.Password='test-only-identity'
    $box.SecretKey.Password='test-only-secret'
    $box.Key.Password='example-local-only'
    $box.Deployment.Text='deployment-local-sample'
    $box.Sender.Text='nobody@example.test'
    $box.MailKey.Password='abcd efgh ijkl mnop'
    $fixture=Read-InputValues
    if ($fixture.SMTP_PASSWORD -cne 'abcdefghijklmnop' -or $fixture.SMTP_PROTOCOL -ne 'smtp' -or $fixture.AI_PROVIDER -ne 'anthropic' -or $fixture.AI_MODEL_NAME -ne $models[1]) {throw 'Default form settings failed.'}
    $store=Join-Path $PSScriptRoot ('credentials\form-check-'+[guid]::NewGuid().ToString('N')+'.tmp')
    try {
        Save-ServiceOptions $fixture
        if ([Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($store)).Contains('example-local-only')) {throw 'Unexpected plaintext.'}
        $restored=Read-ServiceOptions
        Show-InputValues $restored
        $new=Read-InputValues
        foreach ($k in $fixture.Keys) {if ($fixture[$k] -cne $new[$k]) {throw 'Settings changed on reload.'}}
        $box.Provider.SelectedIndex=0
        $box.MailService.SelectedIndex=3
        if ($box.Key.Password -or $box.MailKey.Password) {throw 'Provider change did not clear credentials.'}
        $box.Key.Password='other-test-only'
        $box.SmtpHost.Text='smtp.example.test'
        $box.Login.Text='smtp-user'
        $box.Port.Text='465'
        $box.Transport.SelectedIndex=1
        $box.MailKey.Password='local-only-credential'
        Save-ServiceOptions (Read-InputValues)
        $other=Read-ServiceOptions
        if ($other.SMTP_PROTOCOL -ne 'smtps' -or $other.SMTP_USERNAME -ne 'smtp-user' -or $other.AI_PROVIDER -ne 'openai') {throw 'Custom SMTP or alternate AI selection failed.'}
        $window.Measure((New-Object Windows.Size(825,694)))
        $window.Arrange((New-Object Windows.Rect(0,0,825,694)))
        $window.UpdateLayout()
        Write-Output 'WPF rendering, input validation, provider switching, both SMTP transports, DPAPI save/update/reload passed.'
    } finally {
        if ([IO.File]::Exists($store)) {Remove-Item -LiteralPath $store}
    }
    exit 0
}

try {
    $initial=Read-ServiceOptions
    $loadedAt=[IO.File]::GetLastWriteTimeUtc($store)
    Show-InputValues $initial
} catch {
    [void][Windows.MessageBox]::Show('无法读取本机服务设置。请使用保存时的 Windows 账户，原配置未更改。','MandarinSpark')
    exit 1
}
$box.Save.Add_Click({
    $box.Info.Foreground='#A03625'
    if ($loadedAt -ne [IO.File]::GetLastWriteTimeUtc($store)) {
        $box.Info.Text='其他窗口已修改配置，请关闭并重新打开。'
        return
    }
    try {$settings=Read-InputValues} catch {
        if ($_.Exception -is [Management.Automation.RuntimeException] -and $_.Exception.Message -match '^(请|AI |Gmail |SMTP )') {
            $box.Info.Text=$_.Exception.Message
        } else {$box.Info.Text='请检查各栏格式后重试。'}
        return
    }
    if (-not ((Get-ServiceStatus $initial).Values -contains $true) -and -not $settings.Count) {
        $box.Info.Text='至少填写一项服务的完整信息即可保存。'
        return
    }
    $before=Get-ServiceStatus $initial
    $after=Get-ServiceStatus $settings
    $disabled=@(foreach ($item in $before.Keys) {if ($before[$item] -and -not $after[$item]) {$item}})
    if ($disabled.Count -gt 0) {
        $question='已清空部分原有配置。确认移除这些服务的本机凭据吗？  '+ ($disabled -join ', ')
        if ([Windows.MessageBox]::Show($window,$question,'MandarinSpark','YesNo','Warning') -ne 'Yes') {return}
    }
    if (-not $settings.AI_API_KEY) {
        $settings.AI_PROVIDER=$providers[$box.Provider.SelectedIndex]
        $settings.AI_MODEL_NAME=$models[$box.Provider.SelectedIndex]
    }
    if (-not $settings.SMTP_ENABLED) {
        $settings.SMTP_ENABLED='false'
        $settings.SMTP_HOST='smtp.gmail.com'
        $settings.SMTP_PORT='587'
        $settings.SMTP_PROTOCOL='smtp'
    }
    try {Save-ServiceOptions $settings}
    catch {$box.Info.Text='未能保存，请检查本机配置目录是否可写。';return}
    $box.Save.IsEnabled=$false
    [void][Windows.MessageBox]::Show($window,"配置已加密保存在本机。正在运行的启动脚本会在约 30 秒内重新加载后端。若服务已关闭，请双击 Start-MandarinSpark.cmd。`n`n保存成功不代表服务商已验证通过。",'MandarinSpark')
    $window.Close()
})
[void]$window.ShowDialog()
