import React from "react";
import { AbsoluteFill, Composition, Img, interpolate, registerRoot, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont as loadMono } from "@remotion/google-fonts/JetBrainsMono";
import { loadFont as loadSans } from "@remotion/google-fonts/Geist";
import session from "../public/session.json";

const mono = loadMono("normal", { weights: ["400", "600"], subsets: ["latin"] }).fontFamily;
const sans = loadSans("normal", { weights: ["400", "600"], subsets: ["latin"] }).fontFamily;
const host = new URL(session.url).host;
const names = session.names.map((n) => n.name);

const T = { ask: 12, read: 88, write: 110, rules: 128, publish: 150, out: 176, reply: 206, browser: 232, rsvp: [282, 308, 334], ask2: 372, curl: 408, reply2: 432, end: 510 };
const box = { background: "#fff", border: "1px solid #E6E4E0", borderRadius: 12, overflow: "hidden", position: "absolute", top: 24, height: 500, boxShadow: "0 1px 3px rgba(0,0,0,.05)" };

const Bar = ({ children }) => (
  <div style={{ height: 38, borderBottom: "1px solid #E6E4E0", display: "flex", alignItems: "center", gap: 7, padding: "0 14px", fontFamily: mono, fontSize: 13, color: "#6B6862" }}>
    {[0, 1, 2].map((i) => <span key={i} style={{ width: 10, height: 10, borderRadius: 5, background: "#DDDAD4" }} />)}
    <span style={{ marginLeft: 8 }}>{children}</span>
  </div>
);
const Ask = ({ at, text }) => {
  const f = useCurrentFrame();
  if (f < at) return null;
  const n = Math.floor((f - at) * 1.1);
  return (
    <div style={{ background: "#F4F2EE", borderRadius: 8, padding: "8px 12px", margin: "0 0 14px" }}>
      <span style={{ color: "#3730A3", fontWeight: 600 }}>&gt; </span>{text.slice(0, n)}
      {n < text.length + 6 ? <span style={{ background: "#1C1B1A", color: "#1C1B1A" }}>.</span> : null}
    </div>
  );
};
const At = ({ at, children, style }) => {
  const f = useCurrentFrame();
  return f < at ? null : <div style={{ margin: "0 0 10px", ...style }}>{children}</div>;
};
const Tool = ({ at, name, arg }) => <At at={at}><span style={{ color: "#10B981" }}>● </span><b style={{ fontWeight: 600 }}>{name}</b>({arg})</At>;

const Demo = () => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: f - T.browser, fps, config: { damping: 200 } });
  const shown = T.rsvp.filter((t) => f >= t).length;
  return (
    <AbsoluteFill style={{ background: "#FAF9F7", color: "#1C1B1A", fontFamily: sans }}>
      <div style={{ ...box, width: 542, left: interpolate(s, [0, 1], [229, 22]) }}>
        <Bar>Claude Code</Bar>
        <div style={{ padding: "16px 18px", fontFamily: mono, fontSize: 14.5, lineHeight: 1.5 }}>
          <Ask at={T.ask} text="Make an RSVP page for Friday dinner and put it online with omee.io" />
          <Tool at={T.read} name="Fetch" arg="https://omee.io/llms.txt" />
          <Tool at={T.write} name="Write" arg="rsvp/index.html" />
          <Tool at={T.rules} name="Write" arg="rsvp/.omee/app.json" />
          <Tool at={T.publish} name="Bash" arg="omee publish ./rsvp" />
          <At at={T.out} style={{ color: "#6B6862", paddingLeft: 18, marginTop: -6 }}>
            {session.publish.slice(1, 3).map((l) => <div key={l}>{l}</div>)}
          </At>
          <At at={T.reply} style={{ margin: "0 0 16px" }}>
            Your page is live at <span style={{ color: "#3730A3" }}>{host}</span>. Claim it within 24 hours to keep it.
          </At>
          <Ask at={T.ask2} text="Who's coming?" />
          <Tool at={T.curl} name="Fetch" arg={<>…omee.io/.omee/data/entries</>} />
          <At at={T.reply2}>{names.length} people so far: {names.slice(0, -1).join(", ")} and {names.at(-1)}.</At>
        </div>
      </div>
      <div style={{ ...box, width: 392, left: 586, opacity: s, transform: `translateX(${(1 - s) * 60}px)` }}>
        <Bar>{host}</Bar>
        <Img src={staticFile(`page${shown}.png`)} style={{ width: 390, height: 460, display: "block" }} />
      </div>
      <div style={{ position: "absolute", bottom: 10, width: "100%", textAlign: "center", fontSize: 14, color: "#6B6862" }}>
        <b style={{ color: "#1C1B1A", fontWeight: 600 }}>omee.io</b> · hosting for what your agent makes
      </div>
    </AbsoluteFill>
  );
};

registerRoot(() => <Composition id="Demo" component={Demo} width={1000} height={560} fps={30} durationInFrames={T.end} />);
