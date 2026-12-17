import Foundation

// The web interface and the native menus share one local preference. Only these
// three values are ever embedded in the HTML or received from the main frame.
enum RiffLanguage: String {
  case auto, en, ru

  private static let key = "riffLanguage"
  private static let lock = NSLock()
  private static var selected =
    RiffLanguage(
      rawValue: UserDefaults.standard.string(forKey: key) ?? ""
    ) ?? .auto

  static var choice: RiffLanguage { lock.withLock { selected } }
  static var system: RiffLanguage {
    Locale.preferredLanguages.first?.split(separator: "-").first == "ru" ? .ru : .en
  }
  static var current: RiffLanguage {
    let value = choice
    return value == .auto ? system : value
  }

  static func select(_ value: RiffLanguage, persist: Bool) {
    lock.withLock { selected = value }
    if persist { UserDefaults.standard.set(value.rawValue, forKey: key) }
  }

  static func localize(_ page: String) -> String {
    guard let head = page.range(of: "<head>") else { return page }
    let metadata =
      "<head><meta name=\"riff-system\" content=\"\(system.rawValue)\">"
      + "<meta name=\"riff-language\" content=\"\(choice.rawValue)\">"
    return page.replacingCharacters(in: head, with: metadata)
  }
}

func riffText(_ russian: String, _ english: String) -> String {
  RiffLanguage.current == .ru ? russian : english
}
