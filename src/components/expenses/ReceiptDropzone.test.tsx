// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { softNavigate } from "@/lib/navigate";
import { ReceiptDropzone } from "./ReceiptDropzone";

vi.mock("@/lib/navigate", () => ({ softNavigate: vi.fn() }));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(softNavigate).mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function responseAt(path: string, status = 200) {
  const response = new Response(null, { status });
  Object.defineProperty(response, "url", { value: new URL(path, window.location.origin).href });
  return response;
}

it("uploads a selected receipt immediately and navigates back to the edit page", async () => {
  fetchMock.mockResolvedValue(responseAt("/expenses/purchase/edit?receipt=uploaded"));
  const user = userEvent.setup();
  const { container } = render(
    <ReceiptDropzone uploadUrl="/expenses/purchase/receipt?returnTo=edit" hasReceipt />,
  );
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File(["%PDF-1.7 test"], "receipt.pdf", { type: "application/pdf" });

  await user.upload(input, file);

  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(fetchMock).toHaveBeenCalledWith("/expenses/purchase/receipt?returnTo=edit", {
    method: "POST",
    body: expect.any(FormData),
  });
  const body = fetchMock.mock.calls[0]?.[1]?.body as FormData;
  expect(body.get("intent")).toBe("upload");
  expect((body.get("receipt") as File).name).toBe("receipt.pdf");
  expect(softNavigate).toHaveBeenCalledWith("/expenses/purchase/edit?receipt=uploaded");
});

it("uploads a dropped receipt immediately", async () => {
  fetchMock.mockResolvedValue(responseAt("/expenses/purchase?receipt=uploaded"));
  const { getByRole } = render(
    <ReceiptDropzone uploadUrl="/expenses/purchase/receipt" hasReceipt={false} />,
  );
  const file = new File(["%PDF-1.7 test"], "receipt.pdf", { type: "application/pdf" });

  fireEvent.drop(getByRole("button", { name: "Attach a receipt" }), {
    dataTransfer: {
      files: [file],
      items: [{ kind: "file", type: file.type, getAsFile: () => file }],
      types: ["Files"],
    },
  });

  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  expect(softNavigate).toHaveBeenCalledWith("/expenses/purchase?receipt=uploaded");
});

it("shows a useful message and does not upload an unsupported file", async () => {
  const { container } = render(
    <ReceiptDropzone uploadUrl="/expenses/purchase/receipt" hasReceipt={false} />,
  );
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File(["GIF89a"], "receipt.gif", { type: "image/gif" });

  fireEvent.change(input, { target: { files: [file] } });

  expect((await screen.findByRole("alert")).textContent).toContain("Choose a valid JPEG, PNG, WebP, or PDF receipt.");
  expect(fetchMock).not.toHaveBeenCalled();
});

it("shows an error when the receipt server is unavailable", async () => {
  fetchMock.mockResolvedValue(responseAt("/expenses/purchase/receipt", 503));
  const user = userEvent.setup();
  const { container } = render(
    <ReceiptDropzone uploadUrl="/expenses/purchase/receipt" hasReceipt={false} />,
  );
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File(["%PDF-1.7 test"], "receipt.pdf", { type: "application/pdf" });

  await user.upload(input, file);

  expect((await screen.findByRole("alert")).textContent).toContain("The receipt could not be uploaded. Try again.");
  expect(softNavigate).not.toHaveBeenCalled();
});
