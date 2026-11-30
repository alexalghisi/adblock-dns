/**
 * Apple configuration profile that makes iOS / iPadOS / macOS send every DNS
 * query to this resolver over HTTPS, on Wi-Fi and mobile data alike.
 */

const escapeXml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function buildMobileConfig(serverUrl: string, deviceName: string, host: string): string {
  const id = host.split(".").reverse().join(".");
  const url = escapeXml(serverUrl);
  const name = escapeXml(deviceName);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>DNSSettings</key>
      <dict>
        <key>DNSProtocol</key>
        <string>HTTPS</string>
        <key>ServerURL</key>
        <string>${url}</string>
      </dict>
      <key>PayloadDisplayName</key>
      <string>Ad Block DNS (${name})</string>
      <key>PayloadIdentifier</key>
      <string>${escapeXml(id)}.dns.${name}</string>
      <key>PayloadType</key>
      <string>com.apple.dnsSettings.managed</string>
      <key>PayloadUUID</key>
      <string>${crypto.randomUUID().toUpperCase()}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Blocks ads, trackers and malware for every app using encrypted DNS.</string>
  <key>PayloadDisplayName</key>
  <string>Ad Block DNS (${name})</string>
  <key>PayloadIdentifier</key>
  <string>${escapeXml(id)}.profile.${name}</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${crypto.randomUUID().toUpperCase()}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;
}
