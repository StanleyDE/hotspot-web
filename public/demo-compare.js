// Two unedited reports from a 15.0 test server with 20 dummies and HotspotLab, which wastes time on
// purpose. Between the runs its coroutine went from 0.3 to 0.1 ms and AllocLoop from 512 to 32 KB per frame.

export const DEMO_BEFORE_TEXT = `Hotspot report, 2026-12-21 02:44:31
Game 15.0.0-public-beta-1-0b66881b, LabAPI 2.0.0

Stuttering: 8 slow frames since measuring started, the last at 02:44:17 (107 ms). Mostly HotspotLab (ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted).

Measuring for 54 s. 20 players.
Tick rate 58.9 of 60 (3199 frames in the last minute)
Frame time avg 16.98 ms, p95 19.02 ms, p99 23.00 ms, worst ever 111 ms
Spikes over the threshold: 8
Managed memory 168 MB, 181 garbage collections since start
Heap grows by about 48177 KB/s, 112.6 collections per minute
Watching 7 event handlers and 2 methods
Live: 911 networked objects, 0 ragdolls, 427 pickups, 0 toys, 35 coroutines

Main thread time per second, by plugin:
    74.21 ms/s  HotspotLab
     0.12 ms/s  SCP:SL
     0.01 ms/s  Hotspot

Heaviest single things:
    30.72 ms/s, max 76.8 ms  HotspotLab  BusyComponent.Update
    20.92 ms/s, max 23.2 ms  HotspotLab  LabPlugin.AllocLoop
    17.74 ms/s, max 0.9 ms  HotspotLab  LabPlugin.BusyLoop

More: hotspot spikes, hotspot top, hotspot entities, hotspot help

Most expensive over 54 s, by ms/s:
   ms/s    avg us   max ms     calls    KB/s  plugin / what
  30.72     532.4     76.8      3135       0  HotspotLab  BusyComponent.Update
  20.92     362.6     23.2      3135   39469  HotspotLab  LabPlugin.AllocLoop
  17.74     307.4      0.9      3135       0  HotspotLab  LabPlugin.BusyLoop
   3.47   14879.0     94.7        13       0  HotspotLab  ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted  [+0.09 ms/s in timed calls inside]  [1 errors]
   1.27   34598.4     69.0         2       0  HotspotLab  MEC _DelayedCall -> LabCommand.Execute (lambda)
   0.10       1.9      0.4      2716       0  SCP:SL  PlayerList._RefreshTitleLoop
   0.09    5016.0      5.0         1       0  HotspotLab  prefix on LabTarget.Work (LabTarget.Prefix)
   0.01       6.6      0.0       104       0  SCP:SL  ControlPanelLights._Animate
   0.01       9.1      0.0        66       0  SCP:SL  RoundSummary._ProcessServerSideCode
   0.01     141.2      0.3         2       0  Hotspot  MEC _DelayedCall -> NetworkCapture.Stop
   0.00       3.9      0.1        30       0  HotspotLab  LabPlugin.Parked
   0.00       0.0      0.0         0       0  SCP:SL  ServerEvents.WaitingForPlayers -> Warhead.OnWaitingForPlayers  [5 calls off the main thread]
   0.00       0.0      0.0         0       0  Hotspot  ServerEvents.WaitingForPlayers -> HotspotPlugin.OnWaitingForPlayers  [5 calls off the main thread]
   0.00       0.0      0.0         0       0  HotspotLab  ServerEvents.WaitingForPlayers -> LabPlugin.OnWaiting  [5 calls off the main thread]

Spikes, newest first:
02:44:17  107 ms, 20 players, 896 KB allocated
    89.9 ms  HotspotLab  ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted
    0.5 ms  HotspotLab  BusyComponent.Update
    0.3 ms  HotspotLab  LabPlugin.BusyLoop
    0.1 ms  HotspotLab  LabPlugin.AllocLoop
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    0.0 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 921 networked objects, 0 ragdolls, 437 pickups, 0 toys, 35 coroutines
02:44:09  86 ms, 20 players, 892 KB allocated
    69.0 ms  HotspotLab  MEC _DelayedCall -> LabCommand.Execute (lambda)
    0.5 ms  HotspotLab  BusyComponent.Update
    0.3 ms  HotspotLab  LabPlugin.BusyLoop
    0.1 ms  HotspotLab  LabPlugin.AllocLoop
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    0.0 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 921 networked objects, 0 ragdolls, 437 pickups, 0 toys, 35 coroutines
02:44:05  50 ms, 20 players, 908 KB allocated
    4.8 ms  HotspotLab  LabPlugin.AllocLoop
    0.5 ms  HotspotLab  BusyComponent.Update
    0.3 ms  HotspotLab  LabPlugin.BusyLoop
    0.0 ms  SCP:SL  ControlPanelLights._Animate
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    27.8 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 891 networked objects, 0 ragdolls, 407 pickups, 0 toys, 5 coroutines
02:44:00  55 ms, 20 players, 720 KB allocated
    0.5 ms  HotspotLab  BusyComponent.Update
    0.3 ms  HotspotLab  LabPlugin.BusyLoop
    0.2 ms  HotspotLab  LabPlugin.AllocLoop
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    37.6 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 891 networked objects, 0 ragdolls, 407 pickups, 0 toys, 5 coroutines
02:44:00  82 ms, 20 players, garbage collection ran
    0.5 ms  HotspotLab  LabPlugin.AllocLoop
    0.5 ms  HotspotLab  BusyComponent.Update
    0.3 ms  HotspotLab  LabPlugin.BusyLoop
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    64.3 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 891 networked objects, 0 ragdolls, 407 pickups, 0 toys, 5 coroutines
02:44:00  92 ms, 20 players, 892 KB allocated
    76.8 ms  HotspotLab  BusyComponent.Update
    0.3 ms  HotspotLab  LabPlugin.BusyLoop
    0.2 ms  HotspotLab  LabPlugin.AllocLoop
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    0.0 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 891 networked objects, 0 ragdolls, 407 pickups, 0 toys, 5 coroutines
02:43:56  84 ms, 20 players, 900 KB allocated
    3.2 ms  HotspotLab  LabPlugin.AllocLoop
    0.5 ms  HotspotLab  BusyComponent.Update
    0.3 ms  HotspotLab  LabPlugin.BusyLoop
    0.0 ms  SCP:SL  ControlPanelLights._Animate
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    63.5 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 891 networked objects, 0 ragdolls, 407 pickups, 0 toys, 5 coroutines
02:43:50  111 ms, 20 players, 896 KB allocated
    94.7 ms  HotspotLab  ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted
    0.5 ms  HotspotLab  BusyComponent.Update
    0.3 ms  HotspotLab  LabPlugin.BusyLoop
    0.1 ms  HotspotLab  LabPlugin.AllocLoop
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    0.0 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 891 networked objects, 0 ragdolls, 407 pickups, 0 toys, 5 coroutines

Objects and coroutines:
Right now:
     911          networked objects
       0          ragdolls
     427          pickups
       0          admin toys
      35          coroutines

Pickups by item:
      85  Ammo9x19
      64  Painkillers
      32  Coin
      30  Ammo556x45
      25  Medkit
      21  Radio
     170  other

Coroutines by plugin:
      32  HotspotLab
      30    LabPlugin.Parked
       1    LabPlugin.BusyLoop
       1    LabPlugin.AllocLoop
       3  SCP:SL
       1    ControlPanelLights._Animate
       1    PlayerList._RefreshTitleLoop
       1    RoundSummary._ProcessServerSideCode

A count that keeps growing over a round, or is higher every round, is usually a leak.

Harmony patches:
Hotspot: 7 patches
    BusyComponent.Update (finalizer)
    BusyComponent.Update (prefix)
    LabEvent.Add (prefix)
    LabEvent.Remove (prefix)
    LabTarget.Prefix (finalizer)
    LabTarget.Prefix (prefix)
    Timing.RunCoroutineInternal (prefix)
HotspotLab: 2 patches
    LabTarget.Work (prefix)
    NetworkServer.NetworkLateUpdate (postfix)

CPU per thread isn't available on this system.
`;

export const DEMO_AFTER_TEXT = `Hotspot report, 2026-12-21 02:45:08
Game 15.0.0-public-beta-1-0b66881b, LabAPI 2.0.0

Stuttering: 5 slow frames since measuring started, the last at 02:45:04 (154 ms). Mostly HotspotLab (BusyComponent.Update).

Measuring for 31 s. 20 players.
Tick rate 59.2 of 60 (1849 frames in the last minute)
Frame time avg 16.90 ms, p95 17.40 ms, p99 19.71 ms, worst ever 154 ms
Spikes over the threshold: 5
Managed memory 144 MB, 209 garbage collections since start
Heap grows by about 13863 KB/s, 36.5 collections per minute
Watching 7 event handlers and 2 methods
Live: 911 networked objects, 0 ragdolls, 427 pickups, 0 toys, 35 coroutines

Main thread time per second, by plugin:
    38.64 ms/s  HotspotLab
     0.12 ms/s  SCP:SL
     0.00 ms/s  Hotspot

Heaviest single things:
    31.24 ms/s, max 70.9 ms  HotspotLab  BusyComponent.Update
     6.17 ms/s, max 2.3 ms  HotspotLab  LabPlugin.BusyLoop
     1.23 ms/s, max 4.2 ms  HotspotLab  LabPlugin.AllocLoop

More: hotspot spikes, hotspot top, hotspot entities, hotspot help

Most expensive over 31 s, by ms/s:
   ms/s    avg us   max ms     calls    KB/s  plugin / what
  31.24     545.0     70.9      1791       0  HotspotLab  BusyComponent.Update
   6.17     107.6      2.3      1791       0  HotspotLab  LabPlugin.BusyLoop
   1.23      21.4      4.2      1791    2425  HotspotLab  LabPlugin.AllocLoop
   0.10       2.0      0.3      1562       0  SCP:SL  PlayerList._RefreshTitleLoop
   0.01       6.9      0.0        61       0  SCP:SL  ControlPanelLights._Animate
   0.01      10.5      0.0        36       0  SCP:SL  RoundSummary._ProcessServerSideCode
   0.00       0.9      0.0         3       0  HotspotLab  ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted

Spikes, newest first:
02:45:04  154 ms, 20 players, 264 KB allocated
    1.1 ms  HotspotLab  BusyComponent.Update
    0.1 ms  HotspotLab  LabPlugin.BusyLoop
    0.1 ms  SCP:SL  PlayerList._RefreshTitleLoop
    0.0 ms  HotspotLab  LabPlugin.AllocLoop
    136.5 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 911 networked objects, 0 ragdolls, 427 pickups, 0 toys, 35 coroutines
02:45:03  80 ms, 20 players, 252 KB allocated
    70.9 ms  HotspotLab  BusyComponent.Update
    0.1 ms  HotspotLab  LabPlugin.BusyLoop
    0.0 ms  HotspotLab  LabPlugin.AllocLoop
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    0.0 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 911 networked objects, 0 ragdolls, 427 pickups, 0 toys, 35 coroutines
02:44:48  64 ms, 20 players, 256 KB allocated
    3.1 ms  HotspotLab  BusyComponent.Update
    0.1 ms  HotspotLab  LabPlugin.BusyLoop
    0.0 ms  HotspotLab  LabPlugin.AllocLoop
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    44.3 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 911 networked objects, 0 ragdolls, 427 pickups, 0 toys, 35 coroutines
02:44:48  51 ms, 20 players, 244 KB allocated
    2.3 ms  HotspotLab  LabPlugin.BusyLoop
    0.5 ms  HotspotLab  BusyComponent.Update
    0.0 ms  HotspotLab  LabPlugin.AllocLoop
    0.0 ms  SCP:SL  RoundSummary._ProcessServerSideCode
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    31.2 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 911 networked objects, 0 ragdolls, 427 pickups, 0 toys, 35 coroutines
02:44:37  52 ms, 20 players
    0.0 ms  SCP:SL  PlayerList._RefreshTitleLoop
    0.0 ms  HotspotLab  ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted
    34.9 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 911 networked objects, 0 ragdolls, 427 pickups, 0 toys, 33 coroutines

Objects and coroutines:
Right now:
     911          networked objects
       0          ragdolls
     427          pickups
       0          admin toys
      35          coroutines

Pickups by item:
      85  Ammo9x19
      64  Painkillers
      32  Coin
      30  Ammo556x45
      25  Medkit
      21  Radio
     170  other

Coroutines by plugin:
      32  HotspotLab
      30    LabPlugin.Parked
       1    LabPlugin.BusyLoop
       1    LabPlugin.AllocLoop
       3  SCP:SL
       1    ControlPanelLights._Animate
       1    PlayerList._RefreshTitleLoop
       1    RoundSummary._ProcessServerSideCode

A count that keeps growing over a round, or is higher every round, is usually a leak.

Harmony patches:
Hotspot: 7 patches
    BusyComponent.Update (finalizer)
    BusyComponent.Update (prefix)
    LabEvent.Add (prefix)
    LabEvent.Remove (prefix)
    LabTarget.Prefix (finalizer)
    LabTarget.Prefix (prefix)
    Timing.RunCoroutineInternal (prefix)
HotspotLab: 2 patches
    LabTarget.Work (prefix)
    NetworkServer.NetworkLateUpdate (postfix)

CPU per thread isn't available on this system.
`;
