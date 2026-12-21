// SPDX-License-Identifier: Apache-2.0
import { uploadFile } from "./upload";

for (const root of document.querySelectorAll<HTMLElement>("[data-upload-model]")) {
  const picker = root.querySelector<HTMLInputElement>("input")!;
  const status = root.querySelector<HTMLElement>("[role=status]")!;
  const cancel = root.querySelector<HTMLElement>("[data-cancel]")!;
  const progress = root.querySelector<HTMLElement>("[data-progress]")!;
  const bar = progress.querySelector<HTMLElement>("[role=progressbar]")!;
  function update(percent: number) {
    bar.setAttribute("aria-valuenow", String(percent));
    bar.querySelector<HTMLElement>("[data-slot=progress-indicator]")!.style.transform = `translateX(-${100 - percent}%)`;
    status.textContent = percent === 100 ? "Verifying file…" : `Uploading ${picker.files?.[0]?.name} · ${percent}%`;
    cancel.hidden = percent === 100;
  }
  picker.onchange = async () => {
    const file = picker.files?.[0];
    if (!file) return;
    const controller = new AbortController();
    cancel.onclick = () => controller.abort();
    progress.hidden = false;
    picker.disabled = true;
    update(0);
    try {
      await uploadFile(root.dataset.uploadModel!, file, controller.signal, update);
      location.replace(location.pathname);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Upload failed.";
      picker.value = "";
      picker.disabled = false;
      cancel.hidden = progress.hidden = true;
    }
  };
}
