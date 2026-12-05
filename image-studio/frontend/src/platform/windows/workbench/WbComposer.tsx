import { WbComposerBottom } from "./WbComposerBottom";
import { WbComposerPrompt } from "./WbComposerPrompt";
import { WbComposerSources } from "./WbComposerSources";
import { WbComposerTools } from "./WbComposerTools";
import "./wb-composer.css";

// Prompt card at the bottom of the canvas column. The root subscribes to
// nothing, so each row only re-renders on its own slice of the store and
// typing reaches just the textarea and the character count.
//
// data-drop-reuse: an image dragged out of the app (canvas copy button, result
// grid, history) can be dropped here to become the source image; the global
// drop handler marks the card with data-drop-active while one hovers it.
export function WbComposer() {
  return (
    <div className="wb-composer" data-drop-reuse="">
      <WbComposerTools />
      <WbComposerSources />
      <WbComposerPrompt />
      <WbComposerBottom />
    </div>
  );
}
