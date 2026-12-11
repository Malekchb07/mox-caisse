@echo off
rem Lance l'installation de Caisse POS (aucun droit administrateur requis).
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Installer.ps1" %*
