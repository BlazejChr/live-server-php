#!/usr/bin/env bash
# Builds dist/live-server-php-linux-x64.vsix and dist/live-server-php-win32-x64.vsix.
# A VSIX is a zip with two manifests, so no npm packages are needed.
set -euo pipefail
cd "$(dirname "$0")/.."

root=$PWD
version=$(node -p "require('./package.json').version")
publisher=$(node -p "require('./package.json').publisher")
repo=BlazejChr/live-server-php
description=$(node -p "require('./package.json').description")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

build() {
  local target=$1 platform=$2
  local stage="$work/$target"
  mkdir -p "$stage/extension/src/platform" "$root/dist"
  cp package.json LICENSE "$stage/extension/"
  # Relative links do not work on the extension page in VS Code, so point them at GitHub.
  sed -E -e "s#\]\((images/[^)]+)\)#](https://raw.githubusercontent.com/$repo/main/\1)#g" \
    -e "s#\]\(([^):]+)\)#](https://github.com/$repo/blob/main/\1)#g" README.md > "$stage/extension/README.md"
  cp src/*.js "$stage/extension/src/"
  cp src/platform/index.js "src/platform/$platform.js" "$stage/extension/src/platform/"

  cat > "$stage/[Content_Types].xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
  <Override PartName="/extension/LICENSE" ContentType="text/plain"/>
</Types>
XML

  cat > "$stage/extension.vsixmanifest" <<XML
<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="live-server-php" Version="$version" Publisher="$publisher" TargetPlatform="$target"/>
    <DisplayName>Live Server - PHP</DisplayName>
    <Description xml:space="preserve">$description</Description>
    <License>extension/LICENSE</License>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true"/>
  </Assets>
</PackageManifest>
XML

  local output="$root/dist/live-server-php-$target.vsix"
  rm -f "$output"
  (cd "$stage" && zip -qr "$output" .)
  echo "Built ${output#"$root/"}"
}

build linux-x64 linux
build win32-x64 windows
