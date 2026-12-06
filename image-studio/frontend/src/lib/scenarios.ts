// 场景模板：电商和漫剧里反复要做的那几件事，一次把模式、比例、背景、
// 「保持不变」和提示词骨架都设好，用户只填【】里的内容。
// 这里只有数据和纯函数；比例换算和参数落地在 state/studioStore.workflow.ts。

import type { BuiltinAspectPreset, ResolutionPreset } from "../components/panel/sizeCapabilities";
import type { BackgroundValue, Mode, OutputFormatValue } from "../types/domain";
import type { EditKeepId } from "./editKeep";

export type ScenarioGroupId = "ecommerce" | "comic" | "general";

// fixed：按场景给的比例出图；followSource：跟着源图的比例，只定分辨率档位。
export type ScenarioSizeMode = "fixed" | "followSource";

export type Scenario = {
  id: string;
  group: ScenarioGroupId;
  name: string;
  // 列表里的一句说明。
  summary: string;
  mode: Mode;
  needsImage: boolean;
  sizeMode: ScenarioSizeMode;
  aspect: BuiltinAspectPreset;
  resolution: Exclude<ResolutionPreset, "auto">;
  background: BackgroundValue;
  outputFormat: OutputFormatValue;
  keep: readonly EditKeepId[];
  // 要用户填的地方用【】标出来。
  prompt: string;
};

export const SCENARIO_GROUPS: readonly { id: ScenarioGroupId; label: string }[] = [
  { id: "ecommerce", label: "电商" },
  { id: "comic", label: "漫剧" },
  { id: "general", label: "通用" },
];

export const SCENARIOS: readonly Scenario[] = [
  {
    id: "product-white",
    group: "ecommerce",
    name: "商品白底主图",
    summary: "纯白背景、居中构图的平台主图",
    mode: "edit",
    needsImage: true,
    sizeMode: "fixed",
    aspect: "1:1",
    resolution: "1k",
    background: "opaque",
    outputFormat: "png",
    keep: ["product"],
    prompt: "把【商品名称】做成电商主图：纯白背景，商品居中、正面略带俯视，占画面约 85%，底部留一道自然的接触阴影；大面积柔和顶光加左右补光，高光干净不过曝、暗部仍有细节；商品的外形、颜色、材质和包装上的文字与 Logo 和原图完全一致；不要添加文字、水印、道具或装饰。",
  },
  {
    id: "product-scene",
    group: "ecommerce",
    name: "商品场景图",
    summary: "把商品放进真实使用场景里拍",
    mode: "edit",
    needsImage: true,
    sizeMode: "fixed",
    aspect: "1:1",
    resolution: "1k",
    background: "auto",
    outputFormat: "png",
    keep: ["product"],
    prompt: "把【商品名称】放进【使用场景，例如北欧风木质餐桌】里拍摄：商品是主体，放在画面【中间】，周围只留【一两件相关道具】陪衬；【上午侧逆光】的自然光，光线方向和投影统一，背景轻微虚化；商品本身的外形、颜色、材质和包装文字保持不变，Logo 不被遮挡。",
  },
  {
    id: "product-cutout",
    group: "ecommerce",
    name: "透明底抠图",
    summary: "只留商品主体，背景透明",
    mode: "edit",
    needsImage: true,
    sizeMode: "followSource",
    aspect: "1:1",
    resolution: "1k",
    background: "transparent",
    outputFormat: "png",
    keep: ["product"],
    prompt: "把【商品】从背景里完整抠出来：只保留商品主体，背景完全透明，边缘干净锐利、不留白边和残留像素；玻璃、纱、发丝这类半透明部分保留自然过渡；不要改变商品的外形、颜色、材质和包装上的文字与 Logo，也不要补画被遮挡的部分。",
  },
  {
    id: "product-model",
    group: "ecommerce",
    name: "模特上身 / 手持",
    summary: "真人展示商品，比例要真实",
    mode: "edit",
    needsImage: true,
    sizeMode: "fixed",
    aspect: "2:3",
    resolution: "1k",
    background: "auto",
    outputFormat: "png",
    keep: ["product"],
    prompt: "让模特展示【商品】：【亚洲女性】模特，【25 岁左右】，表情【自然微笑】，【手持】这件商品，【半身】构图；商品在画面里清晰可见，手指不遮住 Logo；【简洁灰色背景】，柔和影棚光；商品的外形、颜色、材质和包装文字与原图完全一致，大小比例符合真实手部与身材。",
  },
  {
    id: "product-poster",
    group: "ecommerce",
    name: "卖点海报",
    summary: "详情页用的竖版海报，留出标题区",
    mode: "edit",
    needsImage: true,
    sizeMode: "fixed",
    aspect: "2:3",
    resolution: "2k",
    background: "auto",
    outputFormat: "png",
    keep: ["product"],
    prompt: "用【商品】做一张电商详情页海报：上方留出标题区，主标题【核心卖点，6 字以内】，副标题【一句补充说明】；商品放在画面下半部分中央，带柔和投影；背景用【同色系渐变】，整体配色【米白加深棕】，留白充足；文字排版整齐、字体简洁有力，不要出现错字或乱码；商品本身保持原样不变。",
  },
  {
    id: "character-sheet",
    group: "comic",
    name: "角色三视图",
    summary: "正面、侧面、背面一张图，画风统一",
    mode: "edit",
    needsImage: true,
    sizeMode: "fixed",
    aspect: "16:9",
    resolution: "2k",
    background: "auto",
    outputFormat: "png",
    keep: ["person", "style"],
    prompt: "根据这张角色图做【角色名】的三视图设定：同一个角色在一张图里并排画出正面、侧面、背面三个视角，站姿统一、身高比例一致、视线水平；【浅灰】纯色背景，全身入画，脚底对齐同一基准线；角色的脸型、发型、发色、服装细节、配饰和体型三个视角完全一致，画风、线条和上色方式与原图统一；不要加文字标注或水印。",
  },
  {
    id: "expression-sheet",
    group: "comic",
    name: "表情包（多格）",
    summary: "九宫格表情，同一个角色不走样",
    mode: "edit",
    needsImage: true,
    sizeMode: "fixed",
    aspect: "1:1",
    resolution: "2k",
    background: "auto",
    outputFormat: "png",
    keep: ["person", "style"],
    prompt: "用这个角色做一套表情包：一张图排成 3×3 九宫格，每格一个半身表情——【开心、生气、委屈、惊讶、无语、害羞、得意、困倦、哭笑不得】；每格背景干净单色，格子之间留细白边；同一个角色的脸型、发型、发色和服装保持一致，画风和线条统一，表情夸张但不变形走样。",
  },
  {
    id: "storyboard",
    group: "comic",
    name: "分镜画面",
    summary: "指定景别和机位的单格分镜",
    mode: "edit",
    needsImage: true,
    sizeMode: "fixed",
    aspect: "16:9",
    resolution: "1k",
    background: "auto",
    outputFormat: "png",
    keep: ["person", "style"],
    prompt: "按这段剧情画一格分镜：【剧情内容，一句话】；景别【中景】，机位【平视】，角色放在画面【左侧三分之一处】；环境是【场景描述】，【傍晚暖光从右侧打来】，气氛【紧张】；角色的脸型、发型、服装和画风与参考图一致；画面顶部留出对白气泡的空间，不要直接画文字。",
  },
  {
    id: "four-panel",
    group: "comic",
    name: "四格漫画",
    summary: "竖排四格，起承转合",
    mode: "edit",
    needsImage: true,
    sizeMode: "fixed",
    aspect: "2:3",
    resolution: "2k",
    background: "auto",
    outputFormat: "png",
    keep: ["person", "style"],
    prompt: "用这个角色画一条竖排四格漫画，每格等高、留细白边：第一格【起：场景和人物登场】，第二格【承：事情发展】，第三格【转：意外发生】，第四格【合：反应或笑点】；四格的景别有变化（远景—中景—近景—特写），角色的脸型、发型、服装和画风四格保持一致；对白气泡留白，不要画文字。",
  },
  {
    id: "photo-restore",
    group: "general",
    name: "老照片修复",
    summary: "去划痕噪点、补清晰度，人不变",
    mode: "edit",
    needsImage: true,
    sizeMode: "followSource",
    aspect: "1:1",
    resolution: "2k",
    background: "auto",
    outputFormat: "png",
    keep: ["person", "composition"],
    prompt: "修复这张老照片：去掉划痕、折痕、霉点、噪点和褪色，补全缺损的边角，把清晰度提到能看清五官和衣服纹理；【保持黑白】，如需上色则肤色自然不过红；人物的脸型、五官、发型、表情、服装和原有构图完全不变；不要美颜、不要换脸、不要添加原照片里没有的人或物。",
  },
  {
    id: "avatar-id",
    group: "general",
    name: "头像 / 证件照",
    summary: "纯色背景的正面像，本人不变",
    mode: "edit",
    needsImage: true,
    sizeMode: "fixed",
    aspect: "1:1",
    resolution: "1k",
    background: "opaque",
    outputFormat: "png",
    keep: ["person"],
    prompt: "把这张照片做成【证件照】：【纯白】背景，正面平视、双肩端正，头部占画面约 60%，均匀柔和的正面光，没有阴影和反光；本人的脸型、五官、发型和肤色保持不变，只做轻微的皮肤瑕疵清理；服装换成【深色正装】，衣领整齐。",
  },
  {
    id: "cover-art",
    group: "general",
    name: "封面配图",
    summary: "留出标题位的封面图，不写字",
    mode: "generate",
    needsImage: false,
    sizeMode: "fixed",
    aspect: "3:2",
    resolution: "2k",
    background: "auto",
    outputFormat: "png",
    keep: [],
    prompt: "画一张【文章主题】的封面配图：主体是【主体描述】，构图上主体居中偏右，左侧留白放标题；风格【扁平插画】，配色【主色加辅色】，光线【柔和自然光】；画面干净、信息集中，缩小到手机上也能看清；不要在图上写任何文字。",
  },
];

// 空白画布上露出来的几个，按常用程度排。
export const FEATURED_SCENARIO_IDS: readonly string[] = [
  "product-white",
  "product-scene",
  "character-sheet",
  "photo-restore",
];

export function findScenario(id: string): Scenario | null {
  return SCENARIOS.find((scenario) => scenario.id === id) ?? null;
}

export function scenariosInGroup(group: ScenarioGroupId): Scenario[] {
  return SCENARIOS.filter((scenario) => scenario.group === group);
}

export function groupedScenarios(): Array<{ id: ScenarioGroupId; label: string; items: Scenario[] }> {
  return SCENARIO_GROUPS.map((group) => ({ id: group.id, label: group.label, items: scenariosInGroup(group.id) }))
    .filter((group) => group.items.length > 0);
}

export function featuredScenarios(): Scenario[] {
  return FEATURED_SCENARIO_IDS.map((id) => findScenario(id)).filter((scenario): scenario is Scenario => scenario !== null);
}

// 提示词里第一个【】的位置，应用完场景就选中它。
export function firstPlaceholderRange(text: string): { start: number; end: number } | null {
  const match = /【[^【】]*】/.exec(text);
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}

export function countPlaceholders(text: string): number {
  return text.match(/【[^【】]*】/g)?.length ?? 0;
}
