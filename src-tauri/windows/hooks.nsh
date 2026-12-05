; Kiwiti used to install as "Kiwi". Before installing, quietly remove that old
; copy (its uninstaller keeps all app data, which lives under the identifier)
; and its old startup entry, so only one Kiwiti is ever installed or started.
!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $R8 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Kiwi" "UninstallString"
  StrCmp $R8 "" kiwiti_old_done
    ReadRegStr $R9 HKCU "Software\kiwi\Kiwi" ""
    nsExec::Exec 'taskkill /F /IM "Kiwi.exe"'
    Pop $R7
    Sleep 500
    StrCmp $R9 "" 0 +3
      ExecWait '$R8 /S'
      Goto kiwiti_old_done
    ExecWait '$R8 /S _?=$R9'
    Delete "$R9\uninstall.exe"
    RMDir "$R9"
  kiwiti_old_done:
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Kiwi"
!macroend
