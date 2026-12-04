import { WbComposerBottom } from "./WbComposerBottom";
import { WbComposerPrompt } from "./WbComposerPrompt";
import { WbComposerSources } from "./WbComposerSources";
import { WbComposerTools } from "./WbComposerTools";
import "./wb-composer.css";

// Prompt card at the bottom of the canvas column. The root subscribes to
// nothing, so each row only re-renders on its own slice of the store and
// typing reaches just the textarea and the character count.
export function WbComposer() {
  return (
    <div className="wb-composer">
      <WbComposerTools />
      <WbComposerSources />
      <WbComposerPrompt />
      <WbComposerBottom />
    </div>
  );
}
