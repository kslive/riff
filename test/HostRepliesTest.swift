// swiftc mac/HostReplies.swift test/HostRepliesTest.swift -o out/test-host-replies
// Keep the writer open throughout. Closing it would hide a full-buffer read.
import Foundation

@main
struct HostRepliesTest {
  static func main() throws {
    let output = Pipe()
    let input = Pipe()
    let reader = HostReplies(output.fileHandleForReading)
    let pipe = input.fileHandleForWriting
    let writer = output.fileHandleForWriting
    func send(_ line: String) throws { try writer.write(contentsOf: Data(line.utf8)) }
    try send("{\"code\":\"owner\"}\n{\"code\":\"other\"}\n")
    let codes = try reader.initialCodes()
    precondition(codes == ["owner", "other"])
    try send("{\"code\":\"local\"}\n{\"address\":null,\"interface\":\"en0\"}\n")
    let owner = try reader.initialCodes(count: 1)
    precondition(owner == ["local"])
    let offline = try reader.request("lan_status", on: pipe)
    precondition(offline["address"] is NSNull && offline["interface"] as? String == "en0")

    // A real host leaves the pipe open after every short response.
    try send("{\"code\":\"new\"}\n")
    let invite = try reader.request("invite", on: pipe)
    precondition(invite["code"] as? String == "new")
    try send("{\"pending\":true}\n")
    let status = try reader.request("invite_status", on: pipe)
    precondition(status["pending"] as? Bool == true)
    try send("{\"ready\":true}\n")
    let update = try reader.request("prepare_update", on: pipe)
    precondition(update["ready"] as? Bool == true)

    try send("{\"code\":\"la")
    do {
      _ = try reader.request("invite", on: pipe, timeout: 0.05)
      fatalError("A partial response must time out")
    } catch HostReplies.Failure.timeout {}
    try send("te\"}\n{\"code\":\"retry\"}\n")
    let retry = try reader.request("invite", on: pipe)
    precondition(retry["code"] as? String == "retry")

    try writer.close()
    do {
      _ = try reader.request("invite", on: pipe)
      fatalError("A closed pipe must fail")
    } catch HostReplies.Failure.closed {}
    print("PASS open pipe, invitation, status, update, partial reply, timeout, retry and EOF")
  }
}
