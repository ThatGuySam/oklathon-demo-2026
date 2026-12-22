# AI coding agent skills and integrations for Unreal, projection mapping, and webcam games on Mac

- `Tease:` Evidence for agent tooling.
- `Lede:` Use this review to plan the agent tooling test on macOS.
- `Why it matters:` The operator needs a repeatable setup at the venue.
- `Go deeper:` [Inspect the source log](sources.md).

Date: 2026-12-21
Status: complete (11 passes, 101 distinct links read; see [sources.md](sources.md))
Bracketed numbers refer to rows in [sources.md](sources.md).

## Scope

This memo covers existing agent skills, MCP servers, and plugins that let Codex and Claude Code work with Unreal Engine. It also covers adjacent tools for projection mapping and webcam or body-tracking input, macOS support, safety, and gaps. It ends with a recommendation for an in-person demo.

It does not cover installing or testing anything. Nothing was installed, and every claim comes from published sources.

The project is testing webcam interaction on a single projector. The repository requires version pins and a seven-day release delay for new tooling.

## Short answer

Use Epic's own Unreal MCP (UE 5.8+, auto-starting in 5.9) with Epic's official Claude Code skill plugin. Codex has only community ports [1](https://github.com/EpicGames/unreal-engine-skills-for-claude-code-plugin)[11](https://dev.epicgames.com/documentation/unreal-engine/unreal-mcp-in-unreal-editor?lang=en-US)[47](https://better-design.com/blog/unreal-mcp).

Use the agent to build the game before the show. Don't make it a live dependency.

Inside Unreal on a Mac, two pieces don't work:
- **Projection warping:** nDisplay is Windows/Linux only. Send Unreal's image out over Syphon (SyphonLink) to MadMapper, TouchDesigner, or Resolume [28](https://dev.epicgames.com/documentation/en-us/unreal-engine/ndisplay-overview-for-unreal-engine)[29](https://github.com/cariasmatico/UE5-Syphon).
- **Webcam capture:** older Mac releases have reported capture failures. Track the body outside Unreal with MediaPipe and send OSC into Unreal [34](https://forums.unrealengine.com/t/unreal-not-seeing-capture-card-macos/487817)[36](https://github.com/fredeerock/mediapipeosc)[78](https://forums.unrealengine.com/t/solution-for-webcam-error-on-macos-cannot-start-capture-missing-info-plist-entry-nscamerausagedescription/1729914).

Next steps:
1. Run a one-day smoke test on the demo Mac.
2. Set up a TouchDesigner-only fallback in case Syphon or OSC fails.

Main uncertainty: no source confirms that SyphonLink or webcam capture works on UE 5.9.

## What the evidence says

### Agent integration with Unreal

- **Official path.** Epic added an in-editor MCP server, Unreal MCP, in UE 5.8. Sources give its release date as 2026-06-17 [2](https://voyager.so/blog/unreal-engine-mcp) or 2026-06-23 [47](https://better-design.com/blog/unreal-mcp), which conflict. It is experimental and serves `http://127.0.0.1:8000/mcp`. Toolsets come from the Toolset Registry, and with tool search on, the agent sees a few meta-tools instead of every tool [11](https://dev.epicgames.com/documentation/unreal-engine/unreal-mcp-in-unreal-editor?lang=en-US)[14](https://dev.epicgames.com/documentation/unreal-engine/API/Plugins/ModelContextProtocol?lang=en-US).
  - UE 5.9 (December 2026) auto-starts the server.
  - 5.9 adds Input, Media, source control, and performance toolsets, plus an Unreal Insights MCP [24](https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-5-9-release-notes?lang=en-US)[47](https://better-design.com/blog/unreal-mcp).
- **Claude Code.** Epic publishes `unreal-engine-skills-for-claude-code` in `claude-plugins-official`. It contains an `unreal-mcp` skill and a SessionStart hook, and its bash hook works on macOS [1](https://github.com/EpicGames/unreal-engine-skills-for-claude-code-plugin).
- **Codex.** Codex has no first-party Unreal skill, only community ports of Epic's skills [7](https://github.com/fairypark/unreal-editor-skills-for-codex)[8](https://github.com/Idris173/unreal-engine-skills-for-codex-plugin)[10](https://github.com/WildCake/unreal-engine-mcp-codex)[75](https://github.com/mazelines/unreal-engine-skills-for-codex-plugin), and most were tested only on Windows.
  - Unreal writes `.codex/config.toml` once and never updates it. Codex reads that file only in trusted projects [47](https://better-design.com/blog/unreal-mcp).
  - The default tool timeout of 60 s is too short, so set `tool_timeout_sec = 120` [2](https://voyager.so/blog/unreal-engine-mcp)[20](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).
  - Calls fail with `approval_policy = "never"` [2](https://voyager.so/blog/unreal-engine-mcp).
- **In-editor panel.** UE 5.9's Unreal Assistant runs Claude Code or Codex through ACP adapters. The adapters are published by the Agent Client Protocol project, not by Epic, and each project asks for approval once [93](https://dev.epicgames.com/documentation/unreal-engine/run-external-ai-agents-in-the-unreal-assistant-panel-in-unreal-engine?lang=en-US)[97](https://github.com/agentclientprotocol/claude-agent-acp)[98](https://github.com/agentclientprotocol/codex-acp).
  - On macOS, launch the editor from Terminal so it can find Node and the adapter [93](https://dev.epicgames.com/documentation/unreal-engine/run-external-ai-agents-in-the-unreal-assistant-panel-in-unreal-engine?lang=en-US).
- **Community servers** mainly matter for UE ≤5.7. Quality varies widely; see the safety section [5](https://github.com/remiphilippe/mcp-unreal)[6](https://github.com/sam-david/unreal-mcp)[39](https://github.com/chongdashu/unreal-mcp)[40](https://ue-mcp.com/)[41](https://github.com/runreal/unreal-mcp)[42](https://enginewire.dev/claude-unreal-engine)[43](https://github.com/Natfii/UnrealClaude)[44](https://github.com/nnlgsakib/unreal-autopilot)[45](https://github.com/flopperam/unreal-engine-mcp).
- **Practitioner evidence.**
  - One firsthand UE 5.8 test worked from a single setup prompt. MCP tools appeared only after restarting the Claude session, Fab licenses needed a human, and large graphs used up context [59](https://incrypted.com/en/guide-to-the-claude-unreal-engine-5-8-setup/).
  - One practitioner says editor Python plus plaintext exports beat the official MCP [57](https://news.ycombinator.com/item?id=49805748). Unity likewise says its CLI is faster and cheaper in tokens than MCP [95](https://voyager.so/blog/unity-mcp). Both are single sources, so treat them as leads.
- **Mac field lessons** [4](https://github.com/chongdashu/unreal-5.9-skill)[108](https://github.com/per-simmons/unreal-agent-harness/blob/master/BUILD-LOG.md)[109](https://github.com/etelyatn/UnrealCortex/issues/322)[110](https://github.com/ChiR24/Unreal_mcp/issues/705)[112](https://github.com/ChiR24/Unreal_mcp/issues/707):
  - A frozen editor can still answer the server.
  - Some tools report success for work that didn't happen.
  - After a crash, CrashReporter or a stale socket can hold the MCP port.
  - Python Remote Execution hangs editor boot on Mac.
  - The MCP connection drops on every editor relaunch.
  - The project should be opened with `open X.uproject`.
- **Runtime boundary.** Editor Python, which powers most MCP tools, is not available in PIE or packaged games [85](https://dev.epicgames.com/documentation/en-us/unreal-engine/scripting-the-unreal-editor-using-python). The agent builds the game; Blueprint or C++ runs it.

### Projection mapping on Mac

- nDisplay does not run on macOS. Epic lists only Windows and Linux [27](https://forums.unrealengine.com/t/ndisplay-for-mac-os/1655444)[28](https://dev.epicgames.com/documentation/en-us/unreal-engine/ndisplay-overview-for-unreal-engine)[46](https://forums.unrealengine.com/t/is-ndisplay-supposed-to-work-on-mac/125300).
- The NDI Unreal SDK is Windows-only [31](https://docs.ndi.video/all/faq/sdk/can-i-use-the-unreal-sdk-on-mac), and Spout is Windows-only [101](https://spout.zeal.co/).
- Syphon is the macOS GPU frame-sharing standard [86](http://syphon.info/). SyphonLink publishes a UE camera as a Syphon source on Apple Silicon [29](https://github.com/cariasmatico/UE5-Syphon). Its limits:
  - It is v1.0, tested only on UE 5.6/5.7.
  - It publishes only during PIE or in packaged builds.
  - It can send but not receive.
- MadMapper (macOS, OSC control, no MCP) [38](https://github.com/cansik/madmapperapi)[61](https://lab.arts.ac.uk/books/projection-mapping/page/projection-mapping-in-madmapper)[87](https://madmapper.com/), TouchDesigner (Mac, Apple Silicon recommended) [99](https://derivative.ca/download), and Resolume can all receive Syphon and do the warping.
- Agent support for the projection tools:
  - **Resolume 7.26+** ships official MCP servers for Claude and Codex on macOS. They can't edit Advanced Output slices or screens, which is the mapping part, and Resolume says they're for building compositions, not live shows [33](https://resolume.com/support/en/mcp-servers)[77](https://resolume.com/blog/34484).
  - **TouchDesigner** has an official MCP server (TDMCP) with authentication and a consent panel, plus 19 skills for Claude and Codex [30](https://github.com/TouchDesigner/TDMCP)[74](https://github.com/TouchDesigner/TDMCPSkills).
  - **MadMapper** has no MCP server [38](https://github.com/cansik/madmapperapi).

### Webcam and body input on Mac

- Users of earlier Unreal releases reported capture failures on Mac. `EnumerateCaptureDevices` returns nothing, and the camera-permission prompt never appears. It worked in 5.2 and broke in 5.3. In 5.4 the crash stopped but the video list was still empty. These reports do not establish whether current versions still fail [34](https://forums.unrealengine.com/t/unreal-not-seeing-capture-card-macos/487817)[78](https://forums.unrealengine.com/t/solution-for-webcam-error-on-macos-cannot-start-capture-missing-info-plist-entry-nscamerausagedescription/1729914)[79](https://forums.unrealengine.com/t/issue-with-mac-camera-mic-permissions-and-device-capture/1314683)[80](https://mindcreatesmeaning.com/unreal-engine-media-player-facetime-webcam-error/).
  - Epic's docs list only Windows and Android [35](https://dev.epicgames.com/documentation/en-us/unreal-engine/playing-live-video-captures-in-unreal-engine).
  - The old WebCameraFeed plugin works only in packaged builds [81](https://github.com/bakjos/WebCameraFeed).
  - I found no evidence either way for 5.8 or 5.9.
- Working pattern: track outside Unreal and send OSC into Unreal's built-in OSC plugin [36](https://github.com/fredeerock/mediapipeosc)[52](https://dev.epicgames.com/documentation/en-us/unreal-engine/osc-plugin-overview-for-unreal-engine)[66](https://relentlessplayvfx.com/camera-controllers-for-unreal-engine-using-mediapipe/).
  - MediaPipe Pose (33 landmarks, multi-person) and Hand Landmarker support macOS [37](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker)[100](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker).
  - The TouchDesigner MediaPipe plugin runs on Mac, offline and GPU-accelerated, with at least 3 frames of delay [63](https://github.com/torinmb/mediapipe-touchdesigner).
  - OAK depth cameras track skeletons on the camera and work with TouchDesigner on macOS [65](https://docs.derivative.ca/OAK).
  - Orbbec body tracking on macOS depends on the camera model [102](https://lightbuzz.com/body-tracking-6-2/)[103](https://github.com/orbbec/OrbbecSDK_v2).
- An iPhone with Continuity Camera can serve as a wired webcam for the tracker [89](https://support.apple.com/en-us/102546).
- Projection pitfalls to plan for: shadows, ambient light, at least 60 fps, and a quick corner-recalibration mode [68](https://www.mtprojection.com/blog/projection-mapping-games-guide-2026.html) (vendor source).

### Safety

- **Epic's server has no authentication.** Any local process, or a browser page on an allowed origin, can call its tools. One of those tools runs arbitrary Python [1](https://github.com/EpicGames/unreal-engine-skills-for-claude-code-plugin)[11](https://dev.epicgames.com/documentation/unreal-engine/unreal-mcp-in-unreal-editor?lang=en-US)[93](https://dev.epicgames.com/documentation/unreal-engine/run-external-ai-agents-in-the-unreal-assistant-panel-in-unreal-engine?lang=en-US).
  - Localhost MCP servers have a history of browser-to-localhost attacks through 0.0.0.0 and DNS rebinding [50](https://www.oligo.security/blog/critical-rce-vulnerability-in-anthropic-mcp-inspector-cve-2025-49596)[51](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-w48q-cv73-mx4w). The MCP spec says local HTTP servers SHOULD use a token [48](https://modelcontextprotocol.io/specification/2025-11-25/basic/security_best_practices).
  - The agent's sandbox doesn't cover this. Claude Code runs local MCP servers outside its Bash sandbox [19](https://code.claude.com/docs/en/sandboxing), and Codex's network proxy doesn't filter MCP connections [22](https://learn.chatgpt.com/docs/llms-full.txt).
- **Community servers range from careful to risky:**
  - UnrealClaude runs Claude Code with permissions skipped and Bash on [43](https://github.com/Natfii/UnrealClaude).
  - Unreal Autopilot runs any Python file dropped into a folder [44](https://github.com/nnlgsakib/unreal-autopilot).
  - Some setups bind to `0.0.0.0` [6](https://github.com/sam-david/unreal-mcp)[41](https://github.com/runreal/unreal-mcp).
  - Flopperam's hosted server sends project data to an outside service with undocumented handling [45](https://github.com/flopperam/unreal-engine-mcp).
  - ue-mcp and EngineWire use per-connection tokens and ask before deletions [40](https://ue-mcp.com/)[42](https://enginewire.dev/claude-unreal-engine)[111](https://github.com/ChiR24/Unreal_mcp/wiki/Troubleshooting).
- **ACP adapter.** `claude-agent-acp` starts Claude Code without the workspace-trust dialog, so open only trusted projects in Unreal Assistant [97](https://github.com/agentclientprotocol/claude-agent-acp).
- **Prompt injection.** Avoid giving one agent private data, untrusted content, and a way to send data out [49](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/)[105](https://simonwillison.net/2025/Apr/9/mcp-prompt-injection/).
  - Keep audience text and web pages out of any agent that holds Unreal MCP.
  - Project text such as object names and comments can carry injected instructions [95](https://voyager.so/blog/unity-mcp).
- **Controls available:**
  - Claude Code permission rules `mcp__unreal-mcp__<tool>`, or `mcp__*` to deny all MCP tools [54](https://code.claude.com/docs/en/permissions).
  - PreToolUse hooks that block with exit 2 [91](https://code.claude.com/docs/en/hooks).
  - Codex `default_tools_approval_mode = "writes"`, plus required approval for destructive tools [20](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)[22](https://learn.chatgpt.com/docs/llms-full.txt).
  - Pin plugins to a commit SHA [70](https://github.com/anthropics/claude-plugins-official).
  - Never use bypass modes outside containers or VMs [54](https://code.claude.com/docs/en/permissions).

## What works

- Epic's Unreal MCP with the official Claude Code plugin on UE 5.8/5.9 Apple Silicon, launched from the project root [1](https://github.com/EpicGames/unreal-engine-skills-for-claude-code-plugin)[47](https://better-design.com/blog/unreal-mcp)[59](https://incrypted.com/en/guide-to-the-claude-unreal-engine-5-8-setup/).
- Agent-built scenes, Blueprints, and materials, checked against the real editor: screenshots, logs, a re-query of actor state [4](https://github.com/chongdashu/unreal-5.9-skill)[44](https://github.com/nnlgsakib/unreal-autopilot)[73](https://github.com/cursor/plugins/tree/main/pstack).
- Tracking outside Unreal with MediaPipe, sent over OSC into Unreal [36](https://github.com/fredeerock/mediapipeosc)[37](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker)[63](https://github.com/torinmb/mediapipe-touchdesigner).
- Syphon from Unreal (SyphonLink), warped in MadMapper or TouchDesigner [29](https://github.com/cariasmatico/UE5-Syphon)[61](https://lab.arts.ac.uk/books/projection-mapping/page/projection-mapping-in-madmapper)[86](http://syphon.info/).

## What to avoid

- Making the agent a live dependency during the audience-facing show. The server is experimental and handles one call at a time on the game thread, a dialog can block it, and it drops on relaunch [11](https://dev.epicgames.com/documentation/unreal-engine/unreal-mcp-in-unreal-editor?lang=en-US)[15](https://dev.epicgames.com/documentation/fortnite/uefn-mcp)[108](https://github.com/per-simmons/unreal-agent-harness/blob/master/BUILD-LOG.md).
- Community servers with permissions skipped or `0.0.0.0` binds [6](https://github.com/sam-david/unreal-mcp)[41](https://github.com/runreal/unreal-mcp)[43](https://github.com/Natfii/UnrealClaude).
- Unreal's Media Framework webcam capture on Mac [78](https://forums.unrealengine.com/t/solution-for-webcam-error-on-macos-cannot-start-capture-missing-info-plist-entry-nscamerausagedescription/1729914)[79](https://forums.unrealengine.com/t/issue-with-mac-camera-mic-permissions-and-device-capture/1314683).
- nDisplay or NDI-from-Unreal on Mac [28](https://dev.epicgames.com/documentation/en-us/unreal-engine/ndisplay-overview-for-unreal-engine)[31](https://docs.ndi.video/all/faq/sdk/can-i-use-the-unreal-sdk-on-mac).
- Enabling Python Remote Execution on Mac (hangs boot) [108](https://github.com/per-simmons/unreal-agent-harness/blob/master/BUILD-LOG.md), and Xcode 26.4 (incompatible) [58](https://dev.epicgames.com/documentation/unreal-engine/macos-development-requirements-for-unreal-engine).
- Browsing the web on the demo Mac while the editor's MCP server is up [50](https://www.oligo.security/blog/critical-rce-vulnerability-in-anthropic-mcp-inspector-cve-2025-49596)[93](https://dev.epicgames.com/documentation/unreal-engine/run-external-ai-agents-in-the-unreal-assistant-panel-in-unreal-engine?lang=en-US).

## Recommendation for the in-person demo

1. **Hardware and engine.** Test the existing Apple Silicon Mac first. Epic recommends M3 or newer and 32 GB [58](https://dev.epicgames.com/documentation/unreal-engine/macos-development-requirements-for-unreal-engine)[24](https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-5-9-release-notes?lang=en-US). Keep Lumen on software ray tracing; Nanite and Virtual Shadow Maps are beta on M2+ [58](https://dev.epicgames.com/documentation/unreal-engine/macos-development-requirements-for-unreal-engine).
2. **Agent setup (rehearsal only).**
   - Enable Unreal MCP and All Toolsets.
   - Install Epic's Claude Code plugin, pinned [1](https://github.com/EpicGames/unreal-engine-skills-for-claude-code-plugin)[70](https://github.com/anthropics/claude-plugins-official).
   - For Codex, hand-edit `.codex/config.toml` with `tool_timeout_sec = 120` and use interactive approvals [2](https://voyager.so/blog/unreal-engine-mcp)[47](https://better-design.com/blog/unreal-mcp).
   - Deny the script-execution tool unless it is needed [54](https://code.claude.com/docs/en/permissions)[91](https://code.claude.com/docs/en/hooks).
   - Commit before every agent session.
3. **Show pipeline (no agent in the loop):**
   - Webcam or a wired iPhone camera [89](https://support.apple.com/en-us/102546) → TouchDesigner with MediaPipe, or a Python MediaPipe tracker → OSC → Unreal game (packaged or PIE) [36](https://github.com/fredeerock/mediapipeosc)[63](https://github.com/torinmb/mediapipe-touchdesigner).
   - Unreal → SyphonLink → MadMapper or TouchDesigner for warping → projector [29](https://github.com/cariasmatico/UE5-Syphon)[87](https://madmapper.com/).
4. **Live agent moment (optional).** Pick one pre-rehearsed change, such as a material color or a spawn rate, through Claude Code in Manual mode. Show the approval prompt on screen as the safety story. Keep audience input out of the agent.
5. **Fallback.** If SyphonLink or OSC fails on 5.9, run the whole interactive projection piece in TouchDesigner with its official MCP and skills [30](https://github.com/TouchDesigner/TDMCP)[74](https://github.com/TouchDesigner/TDMCPSkills). Show the Unreal agent build as a separate, recorded segment.
6. **Venue checklist:**
   - Launch the editor from Terminal [93](https://dev.epicgames.com/documentation/unreal-engine/run-external-ai-agents-in-the-unreal-assistant-panel-in-unreal-engine?lang=en-US).
   - Start the agent after the server is up [59](https://incrypted.com/en/guide-to-the-claude-unreal-engine-5-8-setup/).
   - If the port is held after a crash, kill CrashReporter [108](https://github.com/per-simmons/unreal-agent-harness/blob/master/BUILD-LOG.md)[109](https://github.com/etelyatn/UnrealCortex/issues/322).
   - Unmirror the displays [61](https://lab.arts.ac.uk/books/projection-mapping/page/projection-mapping-in-madmapper).
   - Turn off browsing.
   - Keep everything offline-capable: the MediaPipe models bundled [63](https://github.com/torinmb/mediapipe-touchdesigner) and no hosted MCP servers [45](https://github.com/flopperam/unreal-engine-mcp).

## Gaps and smallest next checks

| Gap | Why it matters | Smallest check |
|---|---|---|
| UE 5.9 Mac webcam capture | Could remove the need for an outside tracker | In 5.9 on the demo Mac, call `EnumerateCaptureDevices` [34](https://forums.unrealengine.com/t/unreal-not-seeing-capture-card-macos/487817) |
| SyphonLink on 5.8/5.9 | Main projection route; tested only on 5.6/5.7 [29](https://github.com/cariasmatico/UE5-Syphon) | Build the plugin in a 5.9 project and receive it in MadMapper |
| Codex Unreal skills on Mac | Every Codex port is Windows-tested [7](https://github.com/fairypark/unreal-editor-skills-for-codex)[8](https://github.com/Idris173/unreal-engine-skills-for-codex-plugin)[10](https://github.com/WildCake/unreal-engine-mcp-codex) | Run Idris173's or Epic's skill text through Codex on the Mac and list actors read-only |
| MediaPipe→OSC→Unreal latency | Fit for game feel; no published numbers [36](https://github.com/fredeerock/mediapipeosc)[66](https://relentlessplayvfx.com/camera-controllers-for-unreal-engine-using-mediapipe/) | Timestamp a frame in the tracker and log its arrival in Unreal |
| UE 5.8 vs 5.9 minimum macOS/Xcode | The sources disagree [24](https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-5-9-release-notes?lang=en-US)[58](https://dev.epicgames.com/documentation/unreal-engine/macos-development-requirements-for-unreal-engine) | Check the Epic Launcher prerequisites on the demo Mac |
| Resolume/MadMapper mapping via agent | No agent can edit Resolume's mapping slices, and MadMapper has no MCP [33](https://resolume.com/support/en/mcp-servers)[38](https://github.com/cansik/madmapperapi) | Do the mapping by hand; don't promise it as an agent feature |

## Disagreements noted

- UE 5.8 release date: 2026-06-17 [2](https://voyager.so/blog/unreal-engine-mcp) vs 2026-06-23 [47](https://better-design.com/blog/unreal-mcp).
- Minimum macOS and Xcode: Sonoma 14.5 and Xcode 26.0 [58](https://dev.epicgames.com/documentation/unreal-engine/macos-development-requirements-for-unreal-engine) vs Sonoma 14.0 and Xcode 16 [24](https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-5-9-release-notes?lang=en-US).
- How well MCP works: Epic and vendors present MCP as the main path [11](https://dev.epicgames.com/documentation/unreal-engine/unreal-mcp-in-unreal-editor?lang=en-US)[93](https://dev.epicgames.com/documentation/unreal-engine/run-external-ai-agents-in-the-unreal-assistant-panel-in-unreal-engine?lang=en-US), while practitioners favor scripting or CLI calls [57](https://news.ycombinator.com/item?id=49805748)[95](https://voyager.so/blog/unity-mcp).

## Research receipt

- Run ID: oklathon-skills-2026-12-21-a
- Skill: sams-deep-research → sams-research (source-priority read). Skill file hash: unavailable.
- Question category: tool and capability comparison, safety, opportunity.
- Research date: 2026-12-21.
- Count: **101 distinct links read** (read or partial with the relevant passage). An additional 18 were logged as unavailable or excluded.
- Access gaps: JS-only Epic community tutorials [3](https://dev.epicgames.com/community/learning/tutorials/8keo8/fortnite-connect-claude-code-codex-grok-build-to-unreal-engine-uefn-mcp-setup)[12](https://dev.epicgames.com/community/learning/tutorials/DEKE/using-the-unreal-engine-5-mcp-server-with-claude-code-codex-cli-and-cursor)[96](https://dev.epicgames.com/community/learning/tutorials/nOdax/unreal-engine-plan-first-build-in-ue-5-9-with-an-ai-agent-and-unreal-mcp-xbox-controller-example); the unrealengine.com news and tech blog (403) [25](https://www.unrealengine.com/news/unreal-engine-5-9-is-now-available)[62](https://www.unrealengine.com/tech-blog/unreal-engine-5-2-brings-native-support-for-apple-silicon-and-other-developments-for-macos); Apple developer docs (title only) [55](https://developer.apple.com/documentation/avfoundation/requesting-authorization-to-capture-and-save-media)[56](https://developer.apple.com/documentation/vision/detecting-human-body-poses-in-images); the Orbbec forum (403) [69](https://3dclub.orbbec3d.com/t/mac-os-support-orbbec-sdk-1-9-3-and-later/3986); UE 5.8 release notes (empty) [82](https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-5-8-release-notes). Several other links returned 404.
- Unresolved checks: see the gap table. No installs or live tests were run.
