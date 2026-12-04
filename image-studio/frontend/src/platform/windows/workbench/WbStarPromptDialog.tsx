import { Github, Heart, Star } from "lucide-react";
import { OpenExternalURL } from "../../../platform/runtime/host";
import { useStudioStore } from "../../../state/studioStore";
import { WbDialog } from "./WbDialog";
import "./wb-save-dialogs.css";

const REPO_URL = "https://github.com/RoseKhlifa/Image-Studio";

// 邀请去仓库点 Star。由 WbDialogGates 在 starPromptOpen 为真时挂载：第一张图
// 生成后自动弹一次（source=auto），标题栏的按钮也能手动呼起（source=manual）。
// 不管点哪个按钮，关掉都走 dismissStarPrompt，它会记下标记不再自动弹。
export function WbStarPromptDialog() {
  const dismiss = useStudioStore((state) => state.dismissStarPrompt);
  const pushToast = useStudioStore((state) => state.pushToast);
  const source = useStudioStore((state) => state.starPromptSource);
  // 手动呼起时可能已经出了很多张图，「第一张图」这句话就不准了。
  const title = source === "auto" ? "第一张图诞生了" : "支持一下 Image Studio";

  async function openStarPage() {
    try {
      await OpenExternalURL(REPO_URL);
      pushToast("已为你打开 GitHub 仓库,点 ★ Star 就完事啦", "success", 4500);
    } catch {
      pushToast("浏览器没拉起来,可以手动访问 github.com/RoseKhlifa/Image-Studio", "warn", 6000);
    }
    dismiss();
  }

  return (
    <WbDialog
      open
      onClose={dismiss}
      title={title}
      icon={<Star fill="currentColor" />}
      width={440}
      footer={(
        <>
          <button type="button" className="wb-btn-primary is-plain" data-autofocus="" onClick={() => void openStarPage()}>
            <Star className="wb-sm" fill="currentColor" aria-hidden="true" />
            去 Star
          </button>
          <button type="button" className="wb-btn" onClick={dismiss}>稍后再说</button>
        </>
      )}
    >
      <div className="wb-star">
        <p>
          如果 Image Studio 帮到了你，愿意去 GitHub 给我一个
          {" "}
          <Star className="wb-xs wb-star-in" fill="currentColor" aria-hidden="true" />
          {" "}
          Star 吗？
        </p>
        <div className="wb-star-repo">
          <Github className="wb-sm" aria-hidden="true" />
          <span className="wb-star-name">RoseKhlifa/Image-Studio</span>
          <Heart className="wb-xs wb-star-heart" fill="currentColor" aria-hidden="true" />
        </div>
        {/* 手动打开的时候这句不成立，只在自动弹出时显示。 */}
        {source === "auto" ? <p className="wb-hint">这个弹窗只会出现这一次，关掉就再也不会打扰你</p> : null}
      </div>
    </WbDialog>
  );
}
