; Inno Setup script for the SariSari Pro Windows apps (cashier and owner).
; The Windows Apps workflow passes the values below with /D, for example:
;   iscc /DAppName="SariSari Pro Cashier" /DAppId="{{...}" /DAppExe="sarisari_pro.exe"
;        /DAppVersion="1.0.0" /DSourceDir="...\build\windows\x64\runner\Release"
;        /DOutputDir="..." /DOutputName="SariSari-Pro-Cashier-Setup" /DIconFile="...\app_icon.ico"
;        installer.iss
;
; Installs for the current user only (no administrator rights needed), into
; %LOCALAPPDATA%\Programs. The app's own data (database, sign-in) lives in
; %APPDATA%\SariSari Pro and is kept when the app is updated or uninstalled.

#ifndef AppName
  #error AppName is required
#endif

[Setup]
AppId={#AppId}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=SariSari Pro
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename={#OutputName}
SetupIconFile={#IconFile}
UninstallDisplayIcon={app}\{#AppExe}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "{cm:LaunchProgram,{#StringChange(AppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
