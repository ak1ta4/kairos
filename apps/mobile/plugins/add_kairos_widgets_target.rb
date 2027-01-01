# frozen_string_literal: true

# Adds the real KairosWidgets WidgetKit extension target to the generated
# Expo iOS project, embeds its .appex in the Kairos app, and adds the main-app
# Swift/ObjC bridge sources to the Kairos target.
#
# Run after `expo prebuild` and before `pod install`:
#   ruby plugins/add_kairos_widgets_target.rb [path/to/Kairos.xcodeproj]

require 'json'
require 'pathname'

begin
  require 'xcodeproj'
rescue LoadError => e
  abort "Falta la gema xcodeproj (viene con CocoaPods): #{e.message}"
end

APP_GROUP_ID = 'group.com.akit4.kairos'
WIDGET_TARGET_NAME = 'KairosWidgets'
WIDGET_BUNDLE_ID = 'com.akit4.kairos.KairosWidgets'
WIDGET_DEPLOYMENT_TARGET = '16.0'
APP_TARGET_NAME = 'Kairos'

script_dir = File.expand_path(__dir__)
mobile_root = File.expand_path('..', script_dir)

project_path = if ARGV[0] && !ARGV[0].strip.empty?
                 File.expand_path(ARGV[0])
               else
                 Dir[File.join(mobile_root, 'ios', '*.xcodeproj')].sort.first
               end

abort "No se encontró el proyecto Xcode en #{File.join(mobile_root, 'ios')}" unless project_path && Dir.exist?(project_path)

project_dir = File.dirname(project_path)
project = Xcodeproj::Project.open(project_path)

main_target = project.targets.find { |t| t.name == APP_TARGET_NAME } ||
              project.targets.find { |t| t.respond_to?(:product_type) && t.product_type == 'com.apple.product-type.application' }
abort "No se encontró el target principal #{APP_TARGET_NAME} en #{project_path}" unless main_target

# --- Sources copied by the Expo config plugin into ios/KairosWidgets ---
widget_dir = File.join(project_dir, 'KairosWidgets')
widget_sources = %w[KairosWidgets.swift KairosHome.swift KairosAccessory.swift]
required_widget_files = widget_sources + %w[Info.plist KairosWidgets.entitlements]
missing_widget_files = required_widget_files.reject { |f| File.file?(File.join(widget_dir, f)) }
unless missing_widget_files.empty?
  abort "Faltan ficheros de la extensión en #{widget_dir}: #{missing_widget_files.join(', ')}. Ejecuta primero `npx expo prebuild --platform ios`."
end

# --- Main app bridge sources ---
bridge_dir = File.join(mobile_root, 'widgets', 'bridge')
bridge_files = %w[KairosGroup.swift KairosSnapshot.swift CompleteReminderIntent.swift ReminderActions.swift KairosWidgetBridge.swift KairosWidgetBridge.m]
missing_bridge_files = bridge_files.reject { |f| File.file?(File.join(bridge_dir, f)) }
unless missing_bridge_files.empty?
  abort "Faltan fuentes del bridge en #{bridge_dir}: #{missing_bridge_files.join(', ')}"
end

# Resolve the version values from the main app so Info.plist can inherit them.
main_info_plist_path = nil
main_config = main_target.build_configurations.first
if main_config
  raw_info_plist = main_config.build_settings['INFOPLIST_FILE']
  if raw_info_plist && !raw_info_plist.to_s.empty?
    main_info_plist_path = File.expand_path(raw_info_plist.to_s.delete('"'), project_dir)
  end
end

def concrete_setting(value)
  return nil unless value.is_a?(String)

  cleaned = value.strip
  cleaned = cleaned[1..-2] if cleaned.start_with?('"') && cleaned.end_with?('"')
  return nil if cleaned.empty?
  return nil if cleaned.include?('$(') || cleaned.include?('${')

  cleaned
end

def plist_string(path, key)
  return nil unless path && File.file?(path)

  plist = Xcodeproj::Plist.read_from_path(path)
  value = plist[key]
  value.is_a?(String) ? value : nil
rescue StandardError
  nil
end

def resolve_version(project, target, info_plist_path, build_key, plist_key, fallback)
  # Prefer the concrete value that the main app actually ships in its Info.plist.
  value = concrete_setting(plist_string(info_plist_path, plist_key))
  return value if value

  target.build_configurations.each do |config|
    value = concrete_setting(config.build_settings[build_key])
    return value if value
  end

  project.build_configurations.each do |config|
    value = concrete_setting(config.build_settings[build_key])
    return value if value
  end

  fallback
end

app_json_path = File.join(mobile_root, 'app.json')
fallback_version = '1.0.0'
fallback_build = '1'
begin
  if File.file?(app_json_path)
    expo_config = JSON.parse(File.read(app_json_path))['expo'] || {}
    fallback_version = concrete_setting(expo_config['version'].to_s) || fallback_version
    ios_build = (expo_config['ios'] || {})['buildNumber']
    fallback_build = concrete_setting(ios_build.to_s) || fallback_build
  end
rescue StandardError
  # Keep conservative defaults if app.json cannot be parsed.
end

marketing_version = resolve_version(
  project, main_target, main_info_plist_path,
  'MARKETING_VERSION', 'CFBundleShortVersionString', fallback_version
)
current_project_version = resolve_version(
  project, main_target, main_info_plist_path,
  'CURRENT_PROJECT_VERSION', 'CFBundleVersion', fallback_build
)

# --- WidgetKit extension target ---
widget_target = project.targets.find { |t| t.name == WIDGET_TARGET_NAME }
if widget_target.nil?
  widget_target = project.new_target(:app_extension, WIDGET_TARGET_NAME, :ios, WIDGET_DEPLOYMENT_TARGET)
end

widget_target.build_configurations.each do |config|
  settings = config.build_settings
  settings['PRODUCT_BUNDLE_IDENTIFIER'] = WIDGET_BUNDLE_ID
  settings['PRODUCT_NAME'] = '$(TARGET_NAME)'
  settings['INFOPLIST_FILE'] = 'KairosWidgets/Info.plist'
  settings['CODE_SIGN_ENTITLEMENTS'] = 'KairosWidgets/KairosWidgets.entitlements'
  settings['GENERATE_INFOPLIST_FILE'] = 'NO'
  settings['PRODUCT_BUNDLE_PACKAGE_TYPE'] = 'XPC!'
  settings['IPHONEOS_DEPLOYMENT_TARGET'] = WIDGET_DEPLOYMENT_TARGET
  settings['SWIFT_ACTIVE_COMPILATION_CONDITIONS'] = '$(inherited) KAIROS_WIDGET'
  settings['SWIFT_VERSION'] = '5.0'
  settings['TARGETED_DEVICE_FAMILY'] = '1'
  settings['SKIP_INSTALL'] = 'YES'
  settings['APPLICATION_EXTENSION_API_ONLY'] = 'YES'
  settings['CODE_SIGN_STYLE'] = 'Automatic'
  settings['MARKETING_VERSION'] = marketing_version
  settings['CURRENT_PROJECT_VERSION'] = current_project_version
  settings['LD_RUNPATH_SEARCH_PATHS'] = [
    '$(inherited)',
    '@executable_path/Frameworks',
    '@executable_path/../../Frameworks'
  ]
end

# --- File references / groups ---
def find_or_create_group(project, name, path)
  group = project.main_group.children.find do |child|
    child.isa == 'PBXGroup' && (child.display_name == name || child.path == path)
  end
  group || project.main_group.new_group(name, path)
end

def find_or_create_file(group, filename)
  file = group.files.find { |f| f.path == filename || File.basename(f.path.to_s) == filename }
  file || group.new_file(filename)
end

def add_to_source_phase(target, file_ref)
  phase = target.source_build_phase
  return if phase.files.any? { |build_file| build_file.file_ref && build_file.file_ref.uuid == file_ref.uuid }

  phase.add_file_reference(file_ref)
end

widget_group = find_or_create_group(project, WIDGET_TARGET_NAME, 'KairosWidgets')
widget_sources.each do |filename|
  add_to_source_phase(widget_target, find_or_create_file(widget_group, filename))
end
find_or_create_file(widget_group, 'Info.plist')
find_or_create_file(widget_group, 'KairosWidgets.entitlements')

bridge_group = find_or_create_group(project, 'KairosBridge', '../widgets/bridge')
bridge_files.each do |filename|
  ref = find_or_create_file(bridge_group, filename)
  add_to_source_phase(main_target, ref)
  add_to_source_phase(widget_target, ref) if %w[KairosGroup.swift KairosSnapshot.swift CompleteReminderIntent.swift].include?(filename)
end

# --- Dependency and Embed App Extensions phase ---
unless main_target.dependencies.any? { |dep| dep.target && dep.target.uuid == widget_target.uuid }
  main_target.add_dependency(widget_target)
end

embed_phase = main_target.build_phases.find do |phase|
  phase.isa == 'PBXCopyFilesBuildPhase' &&
    %w[Embed\ App\ Extensions Embed\ Foundation\ Extensions].include?(phase.name)
end
unless embed_phase
  embed_phase = project.new(Xcodeproj::Project::Object::PBXCopyFilesBuildPhase)
  embed_phase.name = 'Embed App Extensions'
  main_target.build_phases << embed_phase
end
embed_phase.dst_subfolder_spec = '13' # PlugIns
embed_phase.dst_path = ''

embed_build_file = embed_phase.files.find do |build_file|
  build_file.file_ref && build_file.file_ref.uuid == widget_target.product_reference.uuid
end
if embed_build_file
  embed_build_file.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
else
  embed_build_file = embed_phase.add_file_reference(widget_target.product_reference)
  embed_build_file.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
end

# --- Target attributes ---
attributes = project.root_object.attributes
attributes['TargetAttributes'] ||= {}
attributes['TargetAttributes'][widget_target.uuid] = {
  'CreatedOnToolsVersion' => '15.0',
  'ProvisioningStyle' => 'Automatic'
}

project.save

puts "KairosWidgets target listo en #{project_path}"
puts "  Bundle ID: #{WIDGET_BUNDLE_ID}"
puts "  iOS mínimo: #{WIDGET_DEPLOYMENT_TARGET}"
puts "  Versión: #{marketing_version} (#{current_project_version})"
puts "  App Group: #{APP_GROUP_ID}"
puts "  Bridge: #{bridge_files.join(', ')} añadido(s) a #{main_target.name}"
puts '  Embed: KairosWidgets.appex -> PlugIns'
