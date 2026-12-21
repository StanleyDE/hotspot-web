// Put together from real Hotspot and HotspotLab output (test server 15.0.0-public-beta-1,
// LabAPI 2.0.0, thread list from Linux). The timeline is made up to show players joining.

export const DEMO_REPORT_TEXT = `Hotspot report, 2026-12-20 20:40:12
Game 15.0.0-public-beta-1-0b66881b, LabAPI 2.0.0

Stuttering: 4 slow frames since measuring started, the last at 20:40:05 (98 ms). Mostly HotspotLab (ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted).

Measuring for 3 min 12 s. 24 players.
Tick rate 58.9 of 60 (3600 frames in the last minute)
Frame time avg 16.98 ms, p95 17.84 ms, p99 24.60 ms, worst ever 144 ms
Spikes over the threshold: 4
Managed memory 157 MB, 94 garbage collections since start
Heap grows by about 3890 KB/s, 29.4 collections per minute
Watching 19 event handlers and 4 methods
Live: 843 networked objects, 6 ragdolls, 408 pickups, 12 toys, 34 coroutines

Main thread time per second, by plugin:
    38.93 ms/s  HotspotLab
     3.32 ms/s  SCP:SL
     0.04 ms/s  Hotspot

Heaviest single things:
    20.87 ms/s, max 80.7 ms  HotspotLab  BusyComponent.Update
    13.04 ms/s, max 0.7 ms  HotspotLab  LabPlugin.BusyLoop
     2.75 ms/s, max 88.0 ms  HotspotLab  ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted

More: hotspot spikes, hotspot top, hotspot entities, hotspot help

Most expensive over 3 min 12 s, by ms/s:
   ms/s    avg us   max ms     calls    KB/s  plugin / what
  20.87     507.5     80.7      7890       0  HotspotLab  BusyComponent.Update
  13.04     303.5      0.7      8250       0  HotspotLab  LabPlugin.BusyLoop
   2.75   12679.2     88.0        42       1  HotspotLab  ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted  [+1.22 ms/s in timed calls inside]  [1 errors]
   2.27      52.8      9.3      8250    3643  HotspotLab  LabPlugin.AllocLoop
   2.66    1017.0     68.0        98       7  SCP:SL  ServerInitializer.CreateLobby
   0.51   19182.9     19.2         1       0  SCP:SL  ServerEvents.WaitingForPlayers -> Warhead.OnWaitingForPlayers
   0.08       2.1      1.2      1432       0  SCP:SL  PlayerList._RefreshTitleLoop
   0.05      74.6      1.4        24       0  SCP:SL  RoundSummary._ProcessServerSideCode
   0.03    1246.3      1.2         1       0  HotspotLab  ServerEvents.WaitingForPlayers -> LabPlugin.OnWaiting
   0.02     933.3      0.9         1       0  Hotspot  ServerEvents.RoundStarted -> HotspotPlugin.OnRoundStarted
   0.01      10.0      0.3        55       0  SCP:SL  ControlPanelLights._Animate
   0.01      34.3      0.3        16       0  SCP:SL  TeslaGateController.DelayedStopIdleParticles
   0.01     416.0      0.4         1       0  Hotspot  ServerEvents.WaitingForPlayers -> HotspotPlugin.OnWaitingForPlayers
   0.00       0.0      0.0         0       0  HotspotLab  ServerEvents.PlayerJoined -> LabPlugin.OnWorkerThread  [5 calls off the main thread]
   0.00       3.0      0.1        30       0  HotspotLab  LabPlugin.Parked

Spikes, newest first:
20:40:05  98 ms, 24 players, 248 KB allocated
    88.0 ms  HotspotLab  ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted
    0.5 ms  HotspotLab  BusyComponent.Update
    0.3 ms  HotspotLab  LabPlugin.BusyLoop
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    0.0 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 847 networked objects, 6 ragdolls, 412 pickups, 12 toys, 34 coroutines
20:39:48  90 ms, 24 players, 180 KB allocated
    84.9 ms  HotspotLab  postfix on NetworkServer.NetworkLateUpdate (LabPlugin.LateUpdatePostfix)
    0.5 ms  HotspotLab  BusyComponent.Update
    0.0 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 845 networked objects, 5 ragdolls, 410 pickups, 12 toys, 34 coroutines
20:39:22  85 ms, 24 players, garbage collection ran, 18432 KB allocated
    80.7 ms  HotspotLab  BusyComponent.Update
    0.3 ms  HotspotLab  LabPlugin.BusyLoop
    0.0 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 843 networked objects, 4 ragdolls, 408 pickups, 12 toys, 34 coroutines
20:38:14  144 ms, 22 players, garbage collection ran, 12640 KB allocated
    0.9 ms  Hotspot  ServerEvents.RoundStarted -> HotspotPlugin.OnRoundStarted
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    126.4 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 820 networked objects, 0 ragdolls, 385 pickups, 10 toys, 34 coroutines

Timeline (10 s buckets, oldest first):
time      avg ms   max ms  players  gc  spikes
20:37:30   16.71     19.4       18   1       0
20:37:40   16.74     20.8       19   0       0
20:37:50   16.78     21.2       20   1       0
20:38:00   16.82     22.6       21   0       0
20:38:10   17.42    144.0       22   2       1
20:38:20   16.86     21.9       22   1       0
20:38:30   16.88     20.5       23   0       0
20:38:40   16.91     22.1       24   1       0
20:38:50   16.94     23.4       24   1       0
20:39:00   16.96     21.8       24   0       0
20:39:10   16.99     22.7       24   1       0
20:39:20   17.28     85.0       24   2       1
20:39:30   16.95     21.6       24   0       0
20:39:40   17.31     90.0       24   0       1
20:39:50   16.97     22.4       24   1       0
20:40:00   17.35     98.0       24   0       1

Objects and coroutines:
Right now, change since the round started in brackets:
     843 (+23)    networked objects
       6 (+6)     ragdolls
     408 (+23)    pickups
      12 (+2)     admin toys
      34 (+31)    coroutines

Pickups by item:
      85  Ammo9x19
      48  Painkillers
      31  Ammo556x45
      29  Medkit
      28  Coin
      19  Radio
     168  other

Coroutines by plugin:
      31  HotspotLab
      30    LabPlugin.Parked
       1    LabPlugin.BusyLoop
       3  SCP:SL
       1    ControlPanelLights._Animate
       1    PlayerList._RefreshTitleLoop
       1    RoundSummary._ProcessServerSideCode

A count that keeps growing over a round, or is higher every round, is usually a leak.

Harmony patches:
Hotspot: 5 patches
    BusyComponent.Update (finalizer)
    BusyComponent.Update (prefix)
    LabEvent.Add (prefix)
    LabEvent.Remove (prefix)
    Timing.RunCoroutineInternal (prefix)
HotspotLab: 2 patches
    LabTarget.Work (prefix)
    NetworkServer.NetworkLateUpdate (postfix)

14 threads, CPU over the last 39.5 s (100% = one full core):
   34.2%  18412   SCPSL (main)
    4.8%  18429   LiteNetLib-Recv
    2.1%  18430   LiteNetLib-Send
    1.4%  18418   GC Finalizer
    0.6%  18421   Worker Thread
    0.3%  18422   Worker Thread
    0.1%  18445   Hotspot-Watchdo
`;
