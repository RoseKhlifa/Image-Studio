import { useLayoutEffect, useRef } from "react";
import { useStudioStore } from "../../../../state/studioStore";
import { useChat } from "../contracts";
import logo from "../brand-icon.png";
import landscape from "../samples/scene-landscape.jpg";
import cat from "../samples/scene-pet.jpg";
import noodles from "../samples/scene-food.jpg";
import photo from "../samples/scene-restore.jpg";
import { TurnCard } from "./TurnCard";
import "./stream.css";

const scenes = [
  [landscape, "风景插画", "山水、城市、四季", "画一所山里的小学，周围都是青山和云雾，早上的阳光"],
  [cat, "萌宠头像", "把宠物画成卡通", "画一只戴着小领结的橘猫，卡通头像"],
  [noodles, "美食海报", "开店做图、发朋友圈", "为一碗热气腾腾的牛肉面设计一张美食海报"],
  [photo, "老照片变新", "修复、上色、变清晰", "修复这张老照片，去除划痕，自然上色，保留原有细节"],
];

function Welcome() {
  const { chat } = useChat();
  function fill(prompt: string) {
    useStudioStore.getState().setField("prompt", prompt);
    document.querySelector<HTMLTextAreaElement>(".isc-main textarea")?.focus();
  }
  return <section className="isc-welcome">
    <div className="isc-greeting"><img src={logo} alt=""/><div>
      <strong>想画点什么？</strong><p>说一句话就能出图，也可以发张照片让我改</p>
    </div></div>
    <div className="isc-label">试试这些</div>
    <div className="isc-scenes">{scenes.map(([src, title, hint, prompt]) =>
      <button type="button" key={title} disabled={chat.busy} onClick={() => fill(prompt)}>
        <img src={src} alt=""/><span><b>{title}</b><small>{hint}</small></span>
      </button>)}</div>
    <div className="isc-label">大家常画</div>
    <div className="isc-quick">{["生日贺卡", "春节海报", "证件照换底色", "画我家狗狗", "手机壁纸"].map(topic =>
      <button type="button" key={topic} disabled={chat.busy} onClick={() => fill(topic)}>{topic}</button>)}</div>
  </section>;
}

export function Conversation() {
  const { chat } = useChat();
  const stream = useRef<HTMLDivElement>(null);
  const turns = chat.turns.filter(t => t.sessionId === chat.current).map(turn => ({
    ...turn, results: [...new Map(turn.results.map(item => [item.id, item])).values()],
  }));
  const empty = !turns.length;
  useLayoutEffect(() => {
    const node = stream.current;
    const viewport = node?.parentElement;
    if (!node || !viewport) return;
    let following = true;
    const scroll = () => {
      following = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 72;
    };
    const resize = new ResizeObserver(() => {
      if (following) viewport.scrollTop = viewport.scrollHeight;
    });
    viewport.scrollTop = empty ? 0 : viewport.scrollHeight;
    if (empty) return;
    resize.observe(node);
    resize.observe(viewport);
    viewport.addEventListener("scroll", scroll);
    return () => {
      resize.disconnect();
      viewport.removeEventListener("scroll", scroll);
    };
  }, [chat.current, empty]);
  const results = new Map(turns.flatMap(t => t.results.map((item, index) =>
    [item.id, { item, number: (item.batchIndex ?? index) + 1 }] as const)));
  return <div ref={stream} className="isc-stream">
    {empty ? <Welcome/> : turns.map(turn =>
      <TurnCard key={turn.id} turn={turn} references={results}/>)}
  </div>;
}
