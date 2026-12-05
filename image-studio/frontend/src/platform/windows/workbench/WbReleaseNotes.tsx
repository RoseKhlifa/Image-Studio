import { useMemo, type ReactNode } from "react";
import { CircleDot, Info, ShieldCheck, Sparkles, TriangleAlert, WandSparkles, Wrench } from "lucide-react";
import { renderReleaseNoteInlines } from "../../../components/common/ReleaseNotes";
import {
  releaseNoteText,
  trimTrailingColon,
  type ReleaseNoteBlock,
  type ReleaseNoteListItem,
} from "../../../lib/releaseNotes";
import { cx } from "./wbPrimitives";

type Heading = Extract<ReleaseNoteBlock, { kind: "heading" }>;
type Section = { heading: Heading | null; blocks: ReleaseNoteBlock[] };

// Level 1 and 2 headings open a section; a level 3 heading inside one stays a
// sub-heading. Text before the first heading is the lead.
function groupSections(blocks: ReleaseNoteBlock[]): Section[] {
  const sections: Section[] = [];
  for (const block of blocks) {
    const current = sections[sections.length - 1];
    if (block.kind === "heading" && (block.level < 3 || !current?.heading)) {
      sections.push({ heading: block, blocks: [] });
    } else if (current) {
      current.blocks.push(block);
    } else {
      sections.push({ heading: null, blocks: [block] });
    }
  }
  return sections;
}

function sectionIcon(title: string): ReactNode {
  const text = title.toLowerCase();
  if (/新功能|新增|亮点|what.?s new|new|feature|highlight/.test(text)) return <Sparkles />;
  if (/修复|fix|bug/.test(text)) return <Wrench />;
  if (/改进|优化|调整|变化|improve|change|polish|tweak/.test(text)) return <WandSparkles />;
  if (/安全|隐私|security|privacy/.test(text)) return <ShieldCheck />;
  if (/移除|不再支持|破坏|breaking|remove|deprecat/.test(text)) return <TriangleAlert />;
  if (/说明|注意|已知|note|known|heads/.test(text)) return <Info />;
  return <CircleDot />;
}

// Release notes in the update dialog: a lead paragraph, then one block per
// section with an icon, dotted lists and indented sub-items.
export function WbReleaseNotes({ blocks, onOpenLink }: { blocks: ReleaseNoteBlock[]; onOpenLink: (href: string) => void }) {
  const sections = useMemo(() => groupSections(blocks), [blocks]);
  const render = (block: ReleaseNoteBlock, key: number) => renderBlock(block, key, onOpenLink);
  return (
    <div className="wb-rn">
      {sections.map((section, index) =>
        section.heading ? (
          <section key={index} className="wb-rn-sec">
            <h4 className="wb-rn-h">
              <span className="wb-rn-ico" aria-hidden="true">{sectionIcon(releaseNoteText(section.heading.inlines))}</span>
              <span>{renderReleaseNoteInlines(section.heading.inlines, onOpenLink)}</span>
            </h4>
            {section.blocks.map(render)}
          </section>
        ) : (
          <div key={index} className="wb-rn-lead">{section.blocks.map(render)}</div>
        ),
      )}
    </div>
  );
}

function renderBlock(block: ReleaseNoteBlock, key: number, onOpenLink: (href: string) => void): ReactNode {
  switch (block.kind) {
    case "heading":
      return <h5 key={key} className="wb-rn-h3">{renderReleaseNoteInlines(block.inlines, onOpenLink)}</h5>;
    case "paragraph":
      return <p key={key} className="wb-rn-p">{renderReleaseNoteInlines(block.inlines, onOpenLink)}</p>;
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List key={key} className={cx("wb-rn-list", block.ordered && "is-ordered")}>
          {block.items.map((item, index) => renderItem(item, index, onOpenLink))}
        </List>
      );
    }
    case "code":
      return <pre key={key} className="wb-rn-pre"><code>{block.text}</code></pre>;
  }
}

function renderItem(item: ReleaseNoteListItem, key: number, onOpenLink: (href: string) => void): ReactNode {
  if (item.children.length === 0) return <li key={key}>{renderReleaseNoteInlines(item.inlines, onOpenLink)}</li>;
  return (
    <li key={key} className="has-sub">
      <span className="wb-rn-lead-in">{renderReleaseNoteInlines(trimTrailingColon(item.inlines), onOpenLink)}</span>
      <ul className="wb-rn-sub">{item.children.map((child, index) => renderItem(child, index, onOpenLink))}</ul>
    </li>
  );
}
