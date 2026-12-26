# Check payloads, not the setup filename: electron-builder can also embed both
# architectures in one installer. Keep its x64-on-ARM64 emulation support.
!macro customInit
  Push $R0
  Push $R1
  StrCpy $R0 "x86"
  ${If} ${IsNativeARM64}
    StrCpy $R0 "arm64"
  ${ElseIf} ${IsNativeAMD64}
    StrCpy $R0 "x64"
  ${EndIf}

  !ifdef APP_ARM64
    StrCpy $R1 "arm64"
    ${If} ${IsNativeARM64}
      Goto doriterm_arch_supported
    ${EndIf}
  !endif
  !ifdef APP_64
    !ifdef APP_ARM64
      StrCpy $R1 "x64/arm64"
    !else
      StrCpy $R1 "x64"
    !endif
    ${If} ${IsNativeAMD64}
    ${OrIf} ${IsNativeARM64}
      Goto doriterm_arch_supported
    ${EndIf}
  !endif

  ${IfNot} ${Silent}
    MessageBox MB_OK|MB_ICONSTOP "This Doriterm installer contains $R1, but this machine runs $R0 Windows. Download the $R0 setup from the Doriterm release page."
  ${EndIf}
  # .onInit may have created /D's directory with SetOutPath. Remove only an
  # empty directory; never remove an existing installation or any user files.
  SetOutPath $TEMP
  RMDir $INSTDIR
  SetErrorLevel 1633 # ERROR_INSTALL_PLATFORM_UNSUPPORTED, including /S.
  Quit

doriterm_arch_supported:
  Pop $R1
  Pop $R0
  !insertmacro doritermCheckSpace
!macroend

# electron-builder removes the old version before it unpacks the new one, and a full disk then leaves no app (#5077).
# customInit runs before that: what does not fit is refused here, while nothing has been changed. Sizes are in MB.
!include "FileFunc.nsh"
!include "LogicLib.nsh"

# Every installer carries one payload's size in KB from its build; an x64 one also runs on ARM.
!macro doritermUnpackedSize _RETURN
  !ifdef APP_64_UNPACKED_SIZE
    StrCpy ${_RETURN} "${APP_64_UNPACKED_SIZE}"
  !endif
  !ifdef APP_ARM64_UNPACKED_SIZE
    ${If} ${IsNativeARM64}
      StrCpy ${_RETURN} "${APP_ARM64_UNPACKED_SIZE}"
    ${EndIf}
  !endif
  IntOp ${_RETURN} ${_RETURN} / 1024
  IntOp ${_RETURN} ${_RETURN} + 1
!macroend

!macro doritermFreeSpace _FOLDER _RETURN
  System::Call 'kernel32::GetDiskFreeSpaceExW(w "${_FOLDER}", *l .s, p 0, p 0) i .s'
  Pop $R9
  Pop ${_RETURN}
  ${If} $R9 == 0
    # Unknown, a network drive for one: nothing is refused for it.
    StrCpy ${_RETURN} "2147483647"
  ${Else}
    System::Int64Op ${_RETURN} / 1048576
    Pop ${_RETURN}
  ${EndIf}
!macroend

!macro doritermVolume _FOLDER _RETURN
  System::Call 'kernel32::GetVolumePathNameW(w "${_FOLDER}", w .s, i 1024) i .s'
  Pop $R9
  Pop ${_RETURN}
!macroend

!macro doritermCheckSpace
  !insertmacro doritermUnpackedSize $0
  # The packed app is nearly all of this installer.
  FileOpen $9 "$EXEPATH" r
  FileSeek $9 0 END $1
  FileClose $9
  IntOp $1 $1 / 1048576
  IntOp $1 $1 + 1
  # Removed before anything is unpacked.
  StrCpy $2 "0"
  ${If} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
    ${GetSize} "$INSTDIR" "/S=0M" $2 $3 $4
  ${EndIf}
  # A margin of a tenth of the app: logs, shortcuts, and sizes on disk that are larger than the files.
  IntOp $3 $0 / 10
  IntOp $3 $3 + $0
  IntOp $3 $3 - $2
  # In the temporary folder: the packed app and an unpacked copy, which is copied into the app's folder.
  IntOp $4 $0 + $1
  !insertmacro doritermVolume "$INSTDIR" $5
  !insertmacro doritermVolume "$TEMP" $6
  ${If} $5 == $6
    IntOp $3 $3 + $4
    StrCpy $4 "0"
  ${EndIf}
  # Asked of the volumes: at a first install the app's folder is not there yet, and Windows says nothing about it.
  !insertmacro doritermFreeSpace "$5" $7
  !insertmacro doritermFreeSpace "$6" $8
  ${If} $7 >= $3
    StrCpy $5 $6
    StrCpy $3 $4
    StrCpy $7 $8
  ${EndIf}
  ${If} $7 < $3
    # The app that is there reads this at its next start and says it once (src/main/update-no-space.ts, #5070).
    # With the window below, the person has just read it.
    ${If} ${Silent}
    ${AndIf} ${FileExists} "$APPDATA\doriface\*.*"
      StrCpy $6 $5 2
      FileOpen $9 "$APPDATA\doriface\update-no-space.json" w
      FileWrite $9 '{"version":"${VERSION}","needsMb":$3,"freeMb":$7,"drive":"$6"}'
      FileClose $9
    ${EndIf}
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONSTOP "Doriterm ${VERSION} needs $3 MB of free space on $5 to install, and $7 MB are free. Nothing was changed. Free some space and try again."
    ${EndIf}
    # The app quit for this update and expects to be started again, once it has let go of its file.
    ${If} ${isForceRun}
    ${AndIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ${For} $9 1 60
        ClearErrors
        FileOpen $8 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" a
        ${IfNot} ${Errors}
          FileClose $8
          ${ExitFor}
        ${EndIf}
        Sleep 500
      ${Next}
      ${StdUtils.ExecShellAsUser} $9 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "open" ""
    ${EndIf}
    # As above: only an empty folder goes.
    SetOutPath $TEMP
    RMDir $INSTDIR
    SetErrorLevel 112 # ERROR_DISK_FULL, including /S.
    Quit
  ${EndIf}
!macroend
