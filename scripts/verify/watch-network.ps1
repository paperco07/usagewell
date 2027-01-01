# Watches the TCP and UDP sockets of a process and everything it starts, as Windows itself lists them.
# Needs no administrator rights. Prints one JSON object per line. Commands on standard input:
#   level <pid>   print the integrity level of that process
#   (end of input) print a summary and stop
param([Parameter(Mandatory)][int]$Root)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading;

public static class Watcher {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Entry {
    public int size, usage, pid; public IntPtr heap; public int module, threads, parent, priority, flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string file;
  }
  [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(int flags, int pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr h, ref Entry e);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr h, ref Entry e);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr process, int access, out IntPtr token);
  [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr data, int size, out int needed);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr sid, int index);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
  [DllImport("iphlpapi.dll")] static extern int GetExtendedTcpTable(IntPtr table, ref int size, bool order, int family, int kind, int reserved);
  [DllImport("iphlpapi.dll")] static extern int GetExtendedUdpTable(IntPtr table, ref int size, bool order, int family, int kind, int reserved);

  static readonly object gate = new object();
  static void Print(string line) { lock (gate) { Console.Out.WriteLine(line); Console.Out.Flush(); } }

  // 0 untrusted, 4096 low, 8192 medium, 12288 high. -1 when Windows does not tell.
  static int Level(int pid) {
    IntPtr process = OpenProcess(0x1000, false, pid), token; int needed, level = -1;
    if (process == IntPtr.Zero) return -1;
    if (OpenProcessToken(process, 8, out token)) {
      IntPtr data = Marshal.AllocHGlobal(256);
      if (GetTokenInformation(token, 25, data, 256, out needed)) {
        IntPtr sid = Marshal.ReadIntPtr(data);
        level = Marshal.ReadInt32(GetSidSubAuthority(sid, Marshal.ReadByte(GetSidSubAuthorityCount(sid)) - 1));
      }
      Marshal.FreeHGlobal(data); CloseHandle(token);
    }
    CloseHandle(process);
    return level;
  }

  static int Port(IntPtr p, int at) { return (Marshal.ReadByte(p, at) << 8) | Marshal.ReadByte(p, at + 1); }
  static string Address(IntPtr p, int at, int length) { byte[] b = new byte[length]; Marshal.Copy(IntPtr.Add(p, at), b, 0, length); return new IPAddress(b).ToString(); }

  static readonly Dictionary<string, bool> seen = new Dictionary<string, bool>();
  static IntPtr buffer = Marshal.AllocHGlobal(1 << 20); static int capacity = 1 << 20;
  static void Sockets(Dictionary<int, bool> tree, bool tcp, bool v6, long at) {
    int size = capacity, family = v6 ? 23 : 2, code;
    while ((code = tcp ? GetExtendedTcpTable(buffer, ref size, false, family, 5, 0) : GetExtendedUdpTable(buffer, ref size, false, family, 1, 0)) == 122) {
      Marshal.FreeHGlobal(buffer); capacity = size *= 2; buffer = Marshal.AllocHGlobal(capacity);
    }
    if (code != 0) throw new Exception("Windows refused the socket list: " + code);
    int count = Marshal.ReadInt32(buffer), row = tcp ? (v6 ? 56 : 24) : (v6 ? 28 : 12), length = v6 ? 16 : 4;
    for (int i = 0; i < count; i++) {
      IntPtr p = IntPtr.Add(buffer, 4 + i * row);
      int pid = Marshal.ReadInt32(p, row - 4);
      if (!tree.ContainsKey(pid)) continue;
      string local, remote = ""; int state = 0;
      if (!tcp) local = Address(p, 0, length) + " " + Port(p, v6 ? 20 : 4);
      else if (v6) { local = Address(p, 0, 16) + " " + Port(p, 20); remote = Address(p, 24, 16) + " " + Port(p, 44); state = Marshal.ReadInt32(p, 48); }
      else { state = Marshal.ReadInt32(p); local = Address(p, 4, 4) + " " + Port(p, 8); remote = Address(p, 12, 4) + " " + Port(p, 16); }
      string line = "\"kind\":\"" + (tcp ? "tcp" : "udp") + "\",\"pid\":" + pid + ",\"local\":\"" + local + "\",\"remote\":\"" + remote + "\",\"listening\":" + (state == 2 ? "true" : "false");
      if (seen.ContainsKey(line)) continue;
      seen[line] = true;
      Print("{" + line + ",\"at\":" + at + "}");
    }
  }

  public static void Run(int root) {
    Thread input = new Thread(delegate () {
      string line;
      while ((line = Console.In.ReadLine()) != null) if (line.StartsWith("level ")) Print("{\"kind\":\"level\",\"pid\":" + int.Parse(line.Substring(6)) + ",\"level\":" + Level(int.Parse(line.Substring(6))) + "}");
      Thread.VolatileWrite(ref stopFlag, 1);
    });
    input.IsBackground = true; input.Start();
    // Programs and sockets are listed by separate threads, so that a slow list of programs does not hide sockets.
    Dictionary<int, bool> tree = new Dictionary<int, bool>(); tree[root] = true; current = tree;
    Stopwatch clock = Stopwatch.StartNew(); long polls = 0, longest = 0, last = 0;
    Thread sockets = new Thread(delegate () {
      while (Thread.VolatileRead(ref stopFlag) == 0) {
        long at = clock.ElapsedMilliseconds; Dictionary<int, bool> now = current;
        if (polls > 1) longest = Math.Max(longest, at - last);
        last = at;
        Sockets(now, true, false, at); Sockets(now, true, true, at); Sockets(now, false, false, at); Sockets(now, false, true, at);
        if (polls++ == 0) Print("{\"kind\":\"ready\"}");
        Thread.Sleep(1);
      }
    });
    sockets.Priority = ThreadPriority.AboveNormal; sockets.Start();
    Entry e = new Entry(); e.size = Marshal.SizeOf(typeof(Entry));
    while (Thread.VolatileRead(ref stopFlag) == 0) {
      long at = clock.ElapsedMilliseconds;
      IntPtr h = CreateToolhelp32Snapshot(2, 0);
      for (bool more = Process32FirstW(h, ref e); more; more = Process32NextW(h, ref e)) {
        if (tree.ContainsKey(e.pid) || !tree.ContainsKey(e.parent)) continue;
        tree = new Dictionary<int, bool>(tree); tree[e.pid] = true; current = tree;
        Print("{\"kind\":\"process\",\"pid\":" + e.pid + ",\"parent\":" + e.parent + ",\"name\":\"" + e.file + "\",\"at\":" + at + "}");
      }
      CloseHandle(h);
      Thread.Sleep(1);
    }
    sockets.Join();
    Print("{\"kind\":\"summary\",\"polls\":" + polls + ",\"averageMs\":" + (polls == 0 ? 0 : clock.ElapsedMilliseconds / polls) + ",\"longestMs\":" + longest + "}");
  }
  static int stopFlag = 0; static volatile Dictionary<int, bool> current;
}
'@
[Watcher]::Run($Root)
