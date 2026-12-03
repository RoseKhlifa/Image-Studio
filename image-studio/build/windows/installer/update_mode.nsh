## In-app updates run the installer as
##   image-studio-<version>-windows-installer.exe /S /UPDATE /D=<install folder>
## Update mode waits for the running app to exit, keeps a desktop shortcut the
## user removed removed, and starts the new version when it is done.

!include "LogicLib.nsh"
!include "FileFunc.nsh"

Var IsUpdate

## Sets $IsUpdate to 1 when /UPDATE is on the command line.
!macro imagestudio.detectUpdateMode
    StrCpy $IsUpdate "0"
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "/UPDATE" $R1
    ${IfNot} ${Errors}
        StrCpy $IsUpdate "1"
    ${EndIf}
!macroend

## The app quits right after it starts an update. Windows refuses to open the
## executable for writing while the process runs (or while anything still holds
## a handle to the exited process), so wait up to 60 seconds until it can be.
## Give up with exit code 2 rather than show a file error nobody can answer in
## a silent install; nothing has been changed at that point.
Function WaitForAppExit
    ${IfNot} ${FileExists} "$INSTDIR\${PRODUCT_EXECUTABLE}"
        Return
    ${EndIf}
    StrCpy $R4 0
    ${Do}
        ClearErrors
        FileOpen $R5 "$INSTDIR\${PRODUCT_EXECUTABLE}" a
        ${IfNot} ${Errors}
            FileClose $R5
            Return
        ${EndIf}
        IntOp $R4 $R4 + 1
        ${If} $R4 >= 120
            SetErrorLevel 2
            Quit
        ${EndIf}
        Sleep 500
    ${Loop}
FunctionEnd
