// Extensible documentation pages for /docs.
// Add a new object to DOCS_PAGES to add a sidebar entry and route (/docs/<slug>).

export const DOCS_PAGES = [
  {
    slug: 'overview',
    title: 'Overview & Installation',
    lead: 'Hotspot is a LabAPI plugin for SCP: Secret Laboratory 15.0 that tells you which plugin is slowing your server down.',
    sections: [
      {
        heading: 'What it measures',
        paragraphs: [
          'Hotspot times every LabAPI and EXILED event handler and MEC coroutine, attributes each one to its owning plugin, and keeps the latest slow frames together with what ran inside them. On demand it also times Harmony patches and Unity component Update methods, records outgoing Mirror network traffic, and writes Perfetto/speedscope traces.',
          'This viewer reads reports in your browser. Opening a report-*.txt file or pasting console output uploads nothing unless you press Share link.',
        ],
      },
      {
        heading: 'Requirements',
        bullets: [
          'SCP:SL 15.0 public beta or early access with LabAPI 2.0.0',
          'Works with or without EXILED 10.0.0-beta1. With EXILED, Hotspot goes into the LabAPI folder as well',
        ],
      },
      {
        heading: 'Installation',
        paragraphs: [
          'Download the release zip from GitHub and unpack it into your server LabAPI folder:',
        ],
        code: 'Windows: %AppData%\\SCP Secret Laboratory\\LabAPI\nLinux:   ~/.config/SCP Secret Laboratory/LabAPI',
        afterParagraphs: [
          'That places Hotspot.dll in plugins/global and 0Harmony.dll in dependencies/global. If you already have 0Harmony.dll 2.4.3 or newer there, keep yours. Restart the server and look for:',
        ],
        afterCode: "Successfully enabled 'Hotspot', Version: ...",
      },
      {
        heading: 'Permissions',
        paragraphs: [
          'Grant hotspot.view in LabAPI/configs/permissions.yml for staff who should run commands from Remote Admin:',
        ],
        code: 'owner:\n  inherited_groups: []\n  permissions:\n  - hotspot.view',
      },
    ],
  },
  {
    slug: 'commands',
    title: 'Commands',
    lead: 'All commands work from the Remote Admin console and the server console. Staff need the hotspot.view permission. hs is the short alias.',
    sections: [
      {
        heading: 'Command reference',
        table: {
          headers: ['Command', 'What it does'],
          rows: [
            ['hotspot', 'Tick rate, frame times, memory and main-thread time per plugin'],
            ['hotspot top [n] [plugin]', 'Most expensive handlers, coroutines and methods; optionally filtered to one plugin'],
            ['hotspot top max|alloc|calls [n] [plugin]', 'The same list sorted by the longest single call, by KB/s or by call count'],
            ['hotspot spikes [n]', 'Slowest recent frames, what ran in them and live object counts'],
            ['hotspot entities', 'Networked objects, ragdolls, pickups, admin toys and running coroutines per plugin'],
            ['hotspot patches [plugin]', 'List every Harmony patch, grouped by the plugin that owns it'],
            ['hotspot threads', 'CPU use per OS thread since the last call (Linux /proc)'],
            ['hotspot deep on', 'Both of the next two at once'],
            ['hotspot deep patches', 'Also time every Harmony patch method (adds a short pause while patching)'],
            ['hotspot deep components [name]', 'Also time Update, LateUpdate and FixedUpdate on plugin and dependency components'],
            ['hotspot deep off', 'Stop deep timing'],
            ['hotspot network [s]', 'Record outgoing Mirror traffic per message type for s seconds (default 30), or show the last capture. Since 1.6.0 the table shows up by itself when the recording ends'],
            ['hotspot trace [s]', 'Record every timed call for s seconds (default 10) into a file for ui.perfetto.dev or speedscope.app'],
            ['hotspot report', 'Write a full report-*.txt file in the Hotspot config folder on a background thread. After 1.3.0 it includes the last network capture'],
            ['hotspot share', 'Upload a report to this viewer and log a link; only runs when you ask. After 1.3.0 it also logs a second link for deleting the report'],
            ['hotspot reset', 'Reset counters to zero; run this right before testing a specific action'],
          ],
        },
      },
    ],
  },
  {
    slug: 'reading',
    title: 'Reading the numbers',
    lead: 'How to read ms/s, max ms, heap growth and spike breakdowns without chasing false positives.',
    sections: [
      {
        heading: 'Core metrics',
        bullets: [
          'ms/s: milliseconds of main-thread time taken per second. At 60 ticks/s the server has 1000 ms/s total, so 33 ms/s is about 3.3% of the main thread.',
          'max ms: the slowest single call observed. This matters more than ms/s for player-visible hitches. One 80 ms handler is a stutter everyone feels; 10 us called 1000 times/s is not.',
          'avg us: average duration of a whole call in microseconds.',
          'KB/s: managed heap growth while that code ran. High KB/s on per-frame code drives garbage collection, which causes spikes.',
          '[+X ms/s in timed calls inside]: nested timed calls are subtracted from the outer handler so per-plugin totals never double-count.',
          '[N errors]: exceptions thrown inside that handler or coroutine step.',
          '[N calls off the main thread]: LabAPI and Unity are not thread-safe. Calls from background threads are counted and flagged instead of timed.',
        ],
      },
      {
        heading: 'Unmeasured time in spikes',
        paragraphs: [
          'Every spike shows how many milliseconds Hotspot saw in timed plugins versus "more than a normal frame that Hotspot didn\'t see". That unmeasured share covers native game code outside coroutines, physics, networking, Harmony transpilers, and untimed Unity components.',
          'If a spike is mostly unmeasured and shows "garbage collection ran", sort Breakdown by KB/s and look for growing counts in Entities.',
        ],
      },
      {
        heading: 'Tips for plugin developers',
        bullets: [
          'Run hotspot reset, trigger the scenario, then run hotspot top 20 YourPlugin.',
          'Coroutines yielding Timing.WaitForOneFrame run every single tick. If they do not need 60 Hz updates, wait longer between steps.',
          'Use hotspot trace 10 and drop the output into ui.perfetto.dev to inspect exact call timelines per frame.',
        ],
      },
    ],
  },
  {
    slug: 'viewer',
    title: 'Using this viewer',
    lead: 'From an opened report to the method to blame, and what the colors mean.',
    sections: [
      {
        heading: 'Finding the cause',
        bullets: [
          'Players feel spikes. Start with the slow frame chart and click the tallest column to see what ran in it.',
          'If most of a column is grey, Hotspot did not see that time. Run hotspot deep on and record another report.',
          'In Breakdown, open a plugin to see its event handlers, coroutines, patches and components. Open a method to see its average call and the spikes it was part of.',
          'Copy on any plugin, method or spike gives you a text block for a bug report. If the report is shared, it includes a link to that exact view.',
        ],
      },
      {
        heading: 'Comparing two reports',
        paragraphs: [
          'Open one report, go to Compare and drop the second one there, or paste its text or share link. The older report counts as before. All rates are per second, so the runs do not have to be equally long, but player count and round phase should be similar.',
          'A report lists its 50 heaviest methods. When a method is missing from a full list it is marked "not listed" instead of new or gone.',
        ],
      },
      {
        heading: 'Shared reports',
        paragraphs: [
          'A shared report can be read by anyone who has the link. It expires after 30 days and search engines are told not to list it.',
          'To take it down earlier, press Delete report in the browser you shared it from, or open the delete link that hotspot share writes to the server console (since 1.6.0 also to whoever ran it in Remote Admin). Reports shared before delete links existed can only expire.',
        ],
      },
      {
        heading: 'Colors',
        table: {
          headers: ['Value', 'Yellow from', 'Red from'],
          rows: [
            ['TPS', 'below 95% of target', 'below 80% of target'],
            ['MSPT p99', '1.5 ticks', '50 ms'],
            ['Spikes', '1', '2 per minute'],
            ['ms/s', '30 (3% of a tick)', '100 (10% of a tick)'],
            ['max ms', 'one tick', '50 ms'],
            ['KB/s', '1,024', '10,240'],
            ['GC per minute', '30', '60'],
            ['Worst frame', '50 ms', '100 ms'],
          ],
        },
      },
      {
        heading: 'Keyboard',
        table: {
          headers: ['Key', 'What it does'],
          rows: [
            ['/', 'Search'],
            ['1 to 8', 'Switch tabs'],
            ['Esc', 'Clear search and plugin filter'],
            ['Left, Right, Enter', 'Move through the slow frame chart and open a spike'],
          ],
        },
      },
    ],
  },
  {
    slug: 'configuration',
    title: 'Configuration & Overhead',
    lead: 'LabAPI/configs/<port>/Hotspot/config.yml is created on first start. Restart the server after changing it.',
    sections: [
      {
        heading: 'Config keys',
        table: {
          headers: ['Key', 'Default', 'Description'],
          rows: [
            ['profile_events', 'true', 'Time LabAPI event handlers'],
            ['profile_coroutines', 'true', 'Time MEC coroutines'],
            ['deep_timing_on_start', 'false', 'Run deep patches and deep components at the first lobby'],
            ['spike_threshold_ms', '50', 'Frames longer than this are recorded as spikes'],
            ['spike_history', '50', 'How many recent spikes to keep'],
            ['log_spikes', 'true', 'Log one console warning per spike, at most every 10 seconds'],
            ['freeze_seconds', '3', 'Write a freeze-*.txt file when no frame finishes for this long (0 disables). Since 1.6.0 also while the server is empty and idles, after at least 10 seconds'],
            ['report_on_round_end', 'false', 'Write a report-*.txt at the end of every round'],
            ['share_url', 'https://hotspot.enzoku.com', 'Where hotspot share uploads reports; leave it empty to turn sharing off'],
          ],
        },
      },
      {
        heading: 'Measured overhead',
        paragraphs: [
          'Measured on a 15.0 public beta server with and without Hotspot:',
        ],
        table: {
          headers: ['Operation', 'Without Hotspot', 'With Hotspot'],
          rows: [
            ['One event handler call', '132-149 ns', '216-240 ns (~85 ns added)'],
            ['One coroutine step', '-', '~33 ns inside wrapper'],
            ['Heap size read', '-', '7 ns'],
            ['Enabling deep timing', '-', '1-4 ms per method, once'],
          ],
        },
      },
    ],
  },
  {
    slug: 'limits',
    title: 'Known limits',
    lead: 'What Hotspot cannot measure directly and how to interpret those gaps.',
    sections: [
      {
        heading: 'What Hotspot cannot see',
        bullets: [
          'Native game code outside coroutines, Unity physics, and Mirror networking. In spikes this shows up as unmeasured frame time.',
          'Harmony transpilers, because they rewrite the target method IL directly.',
          'Predicates passed to Timing.WaitUntilTrue and Timing.WaitUntilFalse. MEC evaluates them outside the coroutine wrapper.',
          'Events that EXILED plugins define themselves. Handlers on EXILED\'s own events are timed since 1.7.0.',
          'Per-thread CPU on Windows hosts. Mono on Windows does not expose OS thread lists; Linux servers read /proc/self/task with thread names.',
        ],
      },
      {
        heading: 'Memory measurement caveats',
        paragraphs: [
          'When the runtime does not expose per-thread allocation counters (Mono under Unity), Hotspot falls back to managed heap growth. Heap growth slightly over-reports because the GC rounds allocations up, includes allocations from other threads during the call, and a GC mid-call can hide bytes allocated before it ran. Use KB/s as a reliable indicator for the biggest allocators rather than exact byte accounting.',
        ],
      },
    ],
  },
];
