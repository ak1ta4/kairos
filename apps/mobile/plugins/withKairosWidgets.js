const { withEntitlementsPlist, withDangerousMod } = require('@expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const APP_GROUP_ID = 'group.com.akit4.kairos';

/**
 * Expo config plugin that:
 * 1. Adds App Group `group.com.akit4.kairos` to the main iOS app entitlements.
 * 2. Copies the native SwiftUI WidgetKit extension sources into `ios/KairosWidgets/`
 *    during `expo prebuild` (Home and Lock Screen).
 *
 * The real Xcode target and the `.appex` embed phase are added after prebuild by
 * `plugins/add_kairos_widgets_target.rb` (Ruby xcodeproj), before `pod install`.
 */
function withKairosWidgets(config) {
  config = withEntitlementsPlist(config, (mod) => {
    const groups = new Set(mod.modResults['com.apple.security.application-groups'] || []);
    groups.add(APP_GROUP_ID);
    mod.modResults['com.apple.security.application-groups'] = Array.from(groups);
    return mod;
  });

  config = withDangerousMod(config, [
    'ios',
    async (mod) => {
      const srcDir = path.join(mod.modRequest.projectRoot, 'widgets', 'ios');
      const dstDir = path.join(mod.modRequest.platformProjectRoot, 'KairosWidgets');
      if (fs.existsSync(srcDir)) {
        fs.mkdirSync(dstDir, { recursive: true });
        for (const file of ['KairosWidgets.swift', 'KairosHome.swift', 'KairosAccessory.swift', 'Info.plist', 'KairosWidgets.entitlements']) {
          const from = path.join(srcDir, file);
          if (fs.existsSync(from)) {
            fs.copyFileSync(from, path.join(dstDir, file));
          }
        }
      }
      return mod;
    },
  ]);

  return config;
}

module.exports = withKairosWidgets;
