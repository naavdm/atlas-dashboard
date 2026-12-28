import { useState } from "react";
import { SampleHome } from "./SampleHome";
import { renderHomeGrid, type useHomeLayout } from "../../components/home/HomeLayout";
import type { Layout } from "../../components/home/home-layout";
import { PreviewMode } from "../../components/home/widget-options";
import { SetupProjection } from "../state";
import type { SetupSnapshot } from "@shared/setup-draft";
import { Modal } from "../ui";
export type PreviewGrid = {
  home: ReturnType<typeof useHomeLayout>;
  nodes: Parameters<typeof renderHomeGrid>[2];
};
export function LayoutPreview({
  layout,
  nodes,
  close,
  records,
}: {
  layout: Layout;
  nodes: PreviewGrid["nodes"];
  close: () => void;
  records?: SetupSnapshot;
}) {
  const [sample, setSample] = useState(false);
  return (
    <Modal title="Home preview" close={close} wide>
      <div className="az-live">
        <div className="az-preview-bar">
          <p role="status">
            {sample
              ? "Sample records won’t be saved."
              : records
                ? "Includes your draft records. Previewing does not apply them."
                : "Preview your workspace or try sample data."}
          </p>
          <div className="az-preview-source" role="group" aria-label="Preview data">
            <button type="button" aria-pressed={!sample} onClick={() => setSample(false)}>
              Your data
            </button>
            <button type="button" aria-pressed={sample} onClick={() => setSample(true)}>
              Sample data
            </button>
          </div>
        </div>
        <div
          className="az-grid atlas-home-shell"
          role="region"
          aria-label={
            sample ? "Sample data preview" : records ? "Preview with draft records" : "Current data preview"
          }
          tabIndex={0}
        >
          <div className="atlas-home">
            <PreviewMode.Provider value={true}>
              {sample ? (
                <SampleHome layout={layout} />
              ) : (
                <SetupProjection.Provider value={records}>
                  {renderHomeGrid(layout, true, nodes, true)}
                </SetupProjection.Provider>
              )}
            </PreviewMode.Provider>
          </div>
        </div>
        <button type="button" className="st-btn primary" onClick={close}>
          Back to review
        </button>
      </div>
    </Modal>
  );
}
