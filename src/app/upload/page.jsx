"use client";

import "./page.css";
import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch, csrfHeaders, API } from "@/lib/api";
import { useMe } from "@/lib/useMe";

const KIND_PAGE = { note: "/notes", pyq: "/pyqs", lab: "/labs" };
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const IMAGE_EXTENSIONS = /\.(png|jpe?g)$/i;

function isImage(file) {
  return IMAGE_EXTENSIONS.test(file.name);
}

async function imagesToPdf(entries, title) {
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();

  for (const { file } of [...entries].sort((a, b) => a.order - b.order)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const image = /\.png$/i.test(file.name)
      ? await pdf.embedPng(bytes)
      : await pdf.embedJpg(bytes);
    const landscape = image.width > image.height;
    const pageWidth = landscape ? 842 : 595;
    const pageHeight = landscape ? 595 : 842;
    const padding = 24;
    const scale = Math.min(
      (pageWidth - padding * 2) / image.width,
      (pageHeight - padding * 2) / image.height,
    );
    const width = image.width * scale;
    const height = image.height * scale;
    const page = pdf.addPage([pageWidth, pageHeight]);
    page.drawImage(image, {
      x: (pageWidth - width) / 2,
      y: (pageHeight - height) / 2,
      width,
      height,
    });
  }

  const bytes = await pdf.save();
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new Error("The combined PDF is over 10 MB. Try fewer or smaller images.");
  }
  const safeTitle = title.trim().replace(/[^a-z0-9-_ ]/gi, "").trim() || "study-material";
  return new File([bytes], `${safeTitle}.pdf`, { type: "application/pdf" });
}

export default function UploadPage() {
  const me = useMe();
  const [subjects, setSubjects] = useState([]);
  const [msg, setMsg] = useState({ type: "", text: "" });
  const [busy, setBusy] = useState(false);

  const [kind, setKind] = useState("note");
  const [source, setSource] = useState("file"); // "file" | "link"
  const [subjectId, setSubjectId] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [selectedImages, setSelectedImages] = useState([]);

  const [subMsg, setSubMsg] = useState({ type: "", text: "" });

  const loadSubjects = () =>
    apiFetch("/api/subjects")
      .then((s) => {
        setSubjects(s);
        setSubjectId((cur) => cur || (s[0] ? String(s[0].id) : ""));
      })
      .catch((e) => setMsg({ type: "error", text: e.message }));

  useEffect(() => {
    loadSubjects();
  }, []);

  function chooseFiles(event) {
    const files = Array.from(event.target.files || []);
    const imageFiles = files.filter(isImage);
    if (imageFiles.length > 0) {
      if (imageFiles.length !== files.length) {
        window.alert("Please upload images separately from PDFs and other files.");
        event.target.value = "";
        setSelectedFile(null);
        setSelectedImages([]);
        return;
      }
      if (files.length > 20 || files.reduce((total, file) => total + file.size, 0) > MAX_FILE_BYTES) {
        window.alert("Choose up to 20 images with a combined size of 10 MB or less.");
        event.target.value = "";
        setSelectedFile(null);
        setSelectedImages([]);
        return;
      }
      setSelectedFile(null);
      setSelectedImages(files.map((file, index) => ({
        id: `${file.name}-${index}-${file.lastModified}`,
        file,
        order: index + 1,
      })));
      window.alert("Images are combined into one PDF. Set each page order below before uploading.");
      return;
    }

    setSelectedImages([]);
    if (files.length > 1) {
      window.alert("Select one PDF or document at a time. Multiple image files are combined into one PDF.");
      event.target.value = "";
      setSelectedFile(null);
      return;
    }
    setSelectedFile(files[0] || null);
  }

  async function submitResource(e) {
    e.preventDefault();
    const form = e.currentTarget;
    if (source === "file" && !selectedFile && selectedImages.length === 0) {
      setMsg({ type: "error", text: "Choose a file or image pages to upload." });
      return;
    }
    if (selectedImages.length > 0) {
      const orders = selectedImages.map((image) => image.order);
      const validOrders = orders.every((order) => Number.isInteger(order) && order >= 1 && order <= orders.length)
        && new Set(orders).size === orders.length;
      if (!validOrders) {
        setMsg({ type: "error", text: `Page order must use each number from 1 to ${orders.length} exactly once.` });
        return;
      }
    }

    const data = new FormData(form);
    const hasUserDescription = Boolean(String(data.get("description") || "").trim());
    data.set("subjectId", subjectId);
    data.set("kind", kind);
    data.set("archived", data.get("archived") ? "true" : "false");
    data.delete("file");
    setBusy(true);
    setMsg({ type: "", text: "" });
    if (source === "file") {
      data.delete("fileUrl");
      try {
        const file = selectedImages.length > 0
          ? await imagesToPdf(selectedImages, form.elements.title.value)
          : selectedFile;
        if (file) data.append("file", file);
      } catch (error) {
        setBusy(false);
        setMsg({ type: "error", text: error.message });
        return;
      }
    } else {
      data.delete("fileUrl");
      data.append("fileUrl", form.elements.fileUrl.value);
    }
    if (kind !== "note") data.delete("unitNumber");
    if (kind !== "pyq") data.delete("academicYear");

    try {
      // Do not set Content-Type: the browser adds the multipart boundary itself.
      const res = await fetch(`${API}/api/resources`, {
        method: "POST",
        credentials: "include",
        headers: await csrfHeaders(),
        body: data,
      });
      if (res.status === 401) {
        window.location.href = "/auth";
        return;
      }
      if (!res.ok) {
        let reason = `Upload failed (${res.status})`;
        try {
          const j = await res.json();
          if (j.message) reason = j.message;
        } catch {}
        throw new Error(reason);
      }
      form.reset();
      setSelectedFile(null);
      setSelectedImages([]);
      setMsg({ type: "ok", text: `Uploaded! It now shows on the ${KIND_PAGE[kind].slice(1)} page. ${hasUserDescription ? "" : "An AI description was generated."}` });
    } catch (err) {
      setMsg({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function addSubject(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    try {
      await apiFetch("/api/subjects", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await csrfHeaders()) },
        body: JSON.stringify({
          code: f.get("code"),
          name: f.get("name"),
          semester: f.get("semester") ? Number(f.get("semester")) : null,
        }),
      });
      form.reset();
      setSubMsg({ type: "ok", text: "Subject added." });
      loadSubjects();
    } catch (err) {
      setSubMsg({ type: "error", text: err.message });
    }
  }

  return (
    <div className="upload-root">
      <div className="upload-card">
        <h2>Upload study material</h2>
        <form onSubmit={submitResource}>
          <label htmlFor="kind">Type</label>
          <select id="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="note">Notes / PDFs</option>
            <option value="pyq">Previous year question paper</option>
            <option value="lab">Lab work</option>
          </select>

          <label htmlFor="subject">Subject</label>
          <select id="subject" value={subjectId} onChange={(e) => setSubjectId(e.target.value)} required>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.code})
              </option>
            ))}
          </select>

          <label htmlFor="title">Title</label>
          <input id="title" name="title" type="text" maxLength={120} required
            placeholder={kind === "note" ? "Unit 4" : kind === "pyq" ? "SEE 2024-25" : "Lab Manual"} />

          <label htmlFor="description">Description (optional; leave blank to generate with AI)</label>
          <textarea id="description" name="description" rows={3} maxLength={500} />

          {kind === "note" && (
            <>
              <label htmlFor="unitNumber">Unit number (optional)</label>
              <input id="unitNumber" name="unitNumber" type="number" min={1} max={20} />
            </>
          )}
          {kind === "pyq" && (
            <>
              <label htmlFor="academicYear">Academic year</label>
              <input id="academicYear" name="academicYear" type="text" placeholder="2024-25" maxLength={20} />
            </>
          )}

          <div className="row">
            <label>
              <input type="radio" checked={source === "file"} onChange={() => setSource("file")} /> Upload a file
            </label>
            <label>
              <input type="radio" checked={source === "link"} onChange={() => setSource("link")} /> Share a link
            </label>
          </div>

          {source === "file" ? (
            <div className="upload-file-picker">
              <label htmlFor="file">Choose a PDF, document, or image pages</label>
              <p>PDF, PPT, DOC, TXT, PNG or JPG · max 10 MB</p>
              <input id="file" name="file" type="file" required
                accept=".pdf,.ppt,.pptx,.doc,.docx,.png,.jpg,.jpeg,.zip,.txt"
                multiple onChange={chooseFiles} />
              {selectedFile && <p className="upload-file-name">{selectedFile.name}</p>}
              {selectedImages.length > 0 && (
                <div className="upload-image-order" aria-label="Image page order">
                  <strong>{selectedImages.length} images will become one PDF</strong>
                  <p>Enter a unique page number for each image.</p>
                  {[...selectedImages].sort((a, b) => a.order - b.order).map((image) => (
                    <label className="upload-image-row" key={image.id}>
                      <span>{image.file.name}</span>
                      <span>
                        Page
                        <input type="number" min={1} max={selectedImages.length}
                          value={image.order}
                          aria-label={`Page order for ${image.file.name}`}
                          onChange={(event) => {
                            const value = event.target.value === "" ? "" : Number(event.target.value);
                            setSelectedImages((current) => current.map((entry) =>
                              entry.id === image.id ? { ...entry, order: value } : entry,
                            ));
                          }} />
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              <label htmlFor="fileUrl">Link (Google Drive, etc.)</label>
              <input id="fileUrl" name="fileUrl" type="url" required placeholder="https://drive.google.com/..." />
            </>
          )}

          <div className="row">
            <input id="archived" name="archived" type="checkbox" />
            <label htmlFor="archived">Put in Archive (old syllabus / outdated)</label>
          </div>

          <button type="submit" disabled={busy || !subjectId}>
            {busy ? "Uploading..." : "Upload"}
          </button>
          {msg.text && <p className={msg.type === "ok" ? "upload-msg-ok" : "upload-msg-error"}>{msg.text}</p>}
        </form>
        <p style={{ marginTop: "1rem" }}>
          <Link href="/">Back to forum</Link>
        </p>
      </div>

      {me?.role === "admin" && (
        <div className="upload-card">
          <h2>Admin: add a subject</h2>
          <form onSubmit={addSubject}>
            <label htmlFor="code">Subject code</label>
            <input id="code" name="code" type="text" maxLength={20} required placeholder="CS3PCDSA" />
            <label htmlFor="name">Name</label>
            <input id="name" name="name" type="text" maxLength={120} required placeholder="Data Structures" />
            <label htmlFor="semester">Semester (1-8)</label>
            <input id="semester" name="semester" type="number" min={1} max={8} />
            <button type="submit">Add subject</button>
            {subMsg.text && (
              <p className={subMsg.type === "ok" ? "upload-msg-ok" : "upload-msg-error"}>{subMsg.text}</p>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
