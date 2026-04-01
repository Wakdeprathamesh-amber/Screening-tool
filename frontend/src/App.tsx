import React, { useEffect, useState } from "react";
import {
  createCandidateWithResume,
  bulkCreateCandidates,
  createRole,
  deleteCandidate,
  listCandidates,
  listRoles,
  pingHealth,
  fetchCandidateScores,
  updateCandidateStatus,
  type BulkUploadError,
  type Candidate,
  type CandidateScore,
  type Role
} from "./api";

type RoleFormState = {
  title: string;
  jd_text: string;
  location: string;
  team_context: string;
};

const initialRoleForm: RoleFormState = {
  title: "",
  jd_text: "",
  location: "",
  team_context: ""
};

type CandidateFormState = {
  name: string;
  email: string;
  years_experience: string;
  source: string;
};

const initialCandidateForm: CandidateFormState = {
  name: "",
  email: "",
  years_experience: "",
  source: ""
};

const App: React.FC = () => {
  const [apiStatus, setApiStatus] = useState<"unknown" | "ok" | "error">(
    "unknown"
  );
  const [loadingHealth, setLoadingHealth] = useState(false);
  const [roles, setRoles] = useState<Role[]>([]);
  const [roleForm, setRoleForm] = useState<RoleFormState>(initialRoleForm);
  const [creatingRole, setCreatingRole] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedRoleId, setSelectedRoleId] = useState<number | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [candidateError, setCandidateError] = useState<string | null>(null);
  const [candidateForm, setCandidateForm] =
    useState<CandidateFormState>(initialCandidateForm);
  const [candidateResume, setCandidateResume] = useState<File | null>(null);
  const [bulkCsv, setBulkCsv] = useState<File | null>(null);
  const [bulkResumes, setBulkResumes] = useState<FileList | null>(null);
  const [bulkMode, setBulkMode] = useState<"csv" | "resumes">("resumes");
  const [bulkUploading, setBulkUploading] = useState(false);
  const [bulkErrors, setBulkErrors] = useState<BulkUploadError[]>([]);
  const [aiScores, setAiScores] = useState<Record<number, CandidateScore>>({});
  const [loadingAi, setLoadingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [selectedCandidateForDetails, setSelectedCandidateForDetails] =
    useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<
    "all" | "under_review" | "shortlisted" | "rejected"
  >("all");
  const [tagFilter, setTagFilter] = useState<
    "all" | "no" | "hire" | "must hire" | "okay okay"
  >("all");
  const [sortBy, setSortBy] = useState<"applied_on" | "ai_score">("ai_score");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const pageSize = 10;

  useEffect(() => {
    const checkHealthAndLoadRoles = async () => {
      try {
        setLoadingHealth(true);
        const status = await pingHealth();
        setApiStatus(status === "ok" ? "ok" : "error");
      } catch {
        setApiStatus("error");
      } finally {
        setLoadingHealth(false);
      }

      try {
        const existingRoles = await listRoles();
        setRoles(existingRoles);
      } catch (err) {
        console.error(err);
      }
    };

    void checkHealthAndLoadRoles();
  }, []);

  useEffect(() => {
    const loadCandidates = async () => {
      if (!selectedRoleId) {
        setCandidates([]);
        return;
      }
      try {
        setLoadingCandidates(true);
        setCandidateError(null);
        const data = await listCandidates(selectedRoleId);
        setCandidates(data);
      } catch (err) {
        console.error(err);
        setCandidateError("Failed to load candidates for this role.");
      } finally {
        setLoadingCandidates(false);
      }
    };

    void loadCandidates();
  }, [selectedRoleId]);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target;
    setRoleForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!roleForm.title.trim() || !roleForm.jd_text.trim()) {
      setError("Title and JD are required.");
      return;
    }
    try {
      setCreatingRole(true);
      const newRole = await createRole({
        title: roleForm.title.trim(),
        jd_text: roleForm.jd_text.trim(),
        location: roleForm.location.trim() || null,
        team_context: roleForm.team_context.trim() || null
      });
      setRoles((prev) => [...prev, newRole]);
      setRoleForm(initialRoleForm);
    } catch (err) {
      console.error(err);
      setError("Failed to create role. Check backend is running.");
    } finally {
      setCreatingRole(false);
    }
  };

  const handleCandidateChange = (
    e: React.ChangeEvent<HTMLInputElement>
  ): void => {
    const { name, value } = e.target;
    setCandidateForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleCandidateFileChange = (
    e: React.ChangeEvent<HTMLInputElement>
  ): void => {
    const file = e.target.files?.[0] ?? null;
    setCandidateResume(file);
  };

  const handleBulkCsvChange = (
    e: React.ChangeEvent<HTMLInputElement>
  ): void => {
    const file = e.target.files?.[0] ?? null;
    setBulkCsv(file);
  };

  const handleBulkResumesChange = (
    e: React.ChangeEvent<HTMLInputElement>
  ): void => {
    const files = e.target.files ?? null;
    setBulkResumes(files);
  };

  const handleSelectRole = (roleId: number): void => {
    setSelectedRoleId(roleId);
    setAiScores({});
    setAiError(null);
    setSelectedCandidateForDetails(null);
    setStatusFilter("all");
    setTagFilter("all");
    setSortBy("ai_score");
    setSortDir("desc");
    setPage(1);
  };

  const handleCreateCandidate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoleId) return;
    if (!candidateForm.name.trim()) {
      setCandidateError("Candidate name is required.");
      return;
    }
    if (!candidateResume) {
      setCandidateError("Please upload a resume file.");
      return;
    }
    try {
      setCandidateError(null);
      const years =
        candidateForm.years_experience.trim() !== ""
          ? Number(candidateForm.years_experience)
          : null;
      const formData = new FormData();
      formData.append("name", candidateForm.name.trim());
      if (candidateForm.email.trim()) {
        formData.append("email", candidateForm.email.trim());
      }
      if (candidateForm.source.trim()) {
        formData.append("source", candidateForm.source.trim());
      }
      if (years !== null && !Number.isNaN(years)) {
        formData.append("years_experience", String(years));
      }
      formData.append("resume", candidateResume);

      const created = await createCandidateWithResume(selectedRoleId, formData);
      setCandidates((prev) => [...prev, created]);
      setCandidateForm(initialCandidateForm);
      setCandidateResume(null);
    } catch (err) {
      console.error(err);
      setCandidateError("Failed to add candidate. Check backend is running.");
    }
  };

  const handleDeleteCandidate = async (candidateId: number) => {
    if (!selectedRoleId) return;
    try {
      await deleteCandidate(selectedRoleId, candidateId);
      setCandidates((prev) => prev.filter((c) => c.id !== candidateId));
    } catch (err) {
      console.error(err);
      setCandidateError("Failed to remove candidate.");
    }
  };

  const handleBulkUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoleId) return;
    if (!bulkResumes?.length && !bulkCsv) {
      setCandidateError("Please upload a CSV and/or one or more resumes.");
      return;
    }
    try {
      setCandidateError(null);
      setBulkErrors([]);
      setBulkUploading(true);
      const formData = new FormData();
      if (bulkCsv) {
        formData.append("csv_file", bulkCsv);
      }
      if (bulkResumes) {
        Array.from(bulkResumes).forEach((file) => {
          formData.append("resumes", file);
        });
      }
      const result = await bulkCreateCandidates(selectedRoleId, formData);
      setCandidates((prev) => [...prev, ...result.created]);
      setBulkErrors(result.errors ?? []);
      setBulkCsv(null);
      setBulkResumes(null);
    } catch (err) {
      console.error(err);
      setCandidateError("Bulk upload failed. Check CSV format and backend.");
    } finally {
      setBulkUploading(false);
    }
  };

  const handleFetchAiScores = async () => {
    if (!selectedRoleId) return;
    try {
      setLoadingAi(true);
      setAiError(null);
      const scores = await fetchCandidateScores(selectedRoleId);
      const map: Record<number, CandidateScore> = {};
      scores.forEach((s) => {
        map[s.candidate_id] = s;
      });
      setAiScores(map);
    } catch (err) {
      console.error(err);
      setAiError(
        "Failed to fetch AI scores. Check OpenAI API key and backend logs."
      );
    } finally {
      setLoadingAi(false);
    }
  };

  const handleStatusChange = async (
    e: React.ChangeEvent<HTMLSelectElement>,
    candidateId: number
  ) => {
    e.stopPropagation();
    if (!selectedRoleId) return;
    const newStatus = e.target.value as
      | "under_review"
      | "shortlisted"
      | "rejected";
    try {
      const updated = await updateCandidateStatus(
        selectedRoleId,
        candidateId,
        newStatus
      );
      setCandidates((prev) =>
        prev.map((c) => (c.id === candidateId ? updated : c))
      );
    } catch (err) {
      console.error(err);
      setCandidateError("Failed to update candidate status.");
    }
  };

  const handleRemoveClick = (
    e: React.MouseEvent<HTMLButtonElement>,
    candidateId: number
  ) => {
    e.stopPropagation();
    void handleDeleteCandidate(candidateId);
  };

  const selectedRole = roles.find((r) => r.id === selectedRoleId) ?? null;

  const filteredAndSortedCandidates = React.useMemo(() => {
    let list = [...candidates];

    // Filter by status
    if (statusFilter !== "all") {
      list = list.filter((c) => (c.status ?? "under_review") === statusFilter);
    }

    // Filter by AI tag
    if (tagFilter !== "all") {
      list = list.filter((c) => {
        const score = aiScores[c.id];
        return score ? score.ai_tag === tagFilter : false;
      });
    }

    // Sort
    list.sort((a, b) => {
      if (sortBy === "ai_score") {
        const sa = aiScores[a.id]?.rating_5 ?? 0;
        const sb = aiScores[b.id]?.rating_5 ?? 0;
        return sortDir === "asc" ? sa - sb : sb - sa;
      }
      // applied_on
      const da = a.applied_on ? new Date(a.applied_on).getTime() : 0;
      const db = b.applied_on ? new Date(b.applied_on).getTime() : 0;
      return sortDir === "asc" ? da - db : db - da;
    });

    return list;
  }, [candidates, aiScores, statusFilter, tagFilter, sortBy, sortDir]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredAndSortedCandidates.length / pageSize)
  );
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * pageSize;
  const pageItems = filteredAndSortedCandidates.slice(
    pageStart,
    pageStart + pageSize
  );
  const hasEvaluations = Object.keys(aiScores).length > 0;

  const handleDownloadEvaluatedCsv = () => {
    if (!selectedRole || !hasEvaluations) return;
    const headers = [
      "candidate_id",
      "name",
      "email",
      "source",
      "years_experience",
      "applied_on",
      "resume_filename",
      "status",
      "ai_score_5",
      "overall_score_100",
      "ai_tag",
      "skills_score",
      "experience_score",
      "domain_score",
      "soft_skills_score",
      "summary_points",
      "risks"
    ];
    const escapeCsv = (value: string) => `"${value.replace(/"/g, "\"\"")}"`;
    const rows = candidates.map((candidate) => {
      const score = aiScores[candidate.id];
      return [
        String(candidate.id),
        candidate.name ?? "",
        candidate.email ?? "",
        candidate.source ?? "",
        candidate.years_experience?.toString() ?? "",
        candidate.applied_on ?? "",
        candidate.resume_filename ?? "",
        candidate.status ?? "under_review",
        score?.rating_5?.toFixed(2) ?? "",
        score?.overall_score?.toFixed(2) ?? "",
        score?.ai_tag ?? "",
        score?.skills_score?.toFixed(2) ?? "",
        score?.experience_score?.toFixed(2) ?? "",
        score?.domain_score?.toFixed(2) ?? "",
        score?.soft_skills_score?.toFixed(2) ?? "",
        score?.summary_points?.join(" | ") ?? "",
        score?.risks?.join(" | ") ?? ""
      ].map(escapeCsv).join(",");
    });
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${selectedRole.title.replace(/\s+/g, "_")}_evaluated_candidates.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(link.href);
  };

  return (
    <div className="app-root">
      <header className="app-header">
        <div>
          <h1>Screening Assistance</h1>
          <p className="subtitle">
            AI-powered resume screening and candidate ranking
          </p>
        </div>
        <div className="status-badge">
          {loadingHealth ? (
            <span className="status status-checking">Checking API…</span>
          ) : apiStatus === "ok" ? (
            <span className="status status-ok">Backend: Online</span>
          ) : (
            <span className="status status-error">Backend: Offline</span>
          )}
        </div>
      </header>

      <main className="layout">
        <section className="card">
          <h2>Create a new role</h2>
          <p className="section-description">
            Define the JD and context. The AI scoring will later use this to
            evaluate incoming resumes.
          </p>
          {error && <div className="alert alert-error">{error}</div>}
          <form className="form" onSubmit={handleCreateRole}>
            <label className="field">
              <span>Role title *</span>
              <input
                type="text"
                name="title"
                value={roleForm.title}
                onChange={handleChange}
                placeholder="e.g. SDE Intern"
              />
            </label>

            <label className="field">
              <span>Job description *</span>
              <textarea
                name="jd_text"
                value={roleForm.jd_text}
                onChange={handleChange}
                placeholder="Paste the JD here. Include responsibilities, must-have and nice-to-have skills."
                rows={6}
              />
            </label>

            <div className="field-grid">
              <label className="field">
                <span>Location (optional)</span>
                <input
                  type="text"
                  name="location"
                  value={roleForm.location}
                  onChange={handleChange}
                  placeholder="e.g. Pune"
                />
              </label>

              <label className="field">
                <span>Team context (optional)</span>
                <input
                  type="text"
                  name="team_context"
                  value={roleForm.team_context}
                  onChange={handleChange}
                  placeholder="e.g. Early-stage SaaS, infra-heavy role"
                />
              </label>
            </div>

            <button
              type="submit"
              className="primary-btn"
              disabled={creatingRole}
            >
              {creatingRole ? "Creating…" : "Create role"}
            </button>
          </form>
        </section>

        <section className="card">
          <h2>Existing roles</h2>
          <p className="section-description">
            These roles are stored in the backend. Next, we&apos;ll attach bulk
            resume uploads and AI ranking to each role.
          </p>

          {roles.length === 0 ? (
            <p className="empty-state">No roles yet. Create your first role.</p>
          ) : (
            <ul className="role-list">
              {roles.map((role) => (
                <li
                  key={role.id}
                  className={`role-item${
                    selectedRoleId === role.id ? " role-item-selected" : ""
                  }`}
                  onClick={() => handleSelectRole(role.id)}
                >
                  <div className="role-main">
                    <h3>{role.title}</h3>
                    {role.location && (
                      <span className="chip chip-soft">{role.location}</span>
                    )}
                  </div>
                  {role.team_context && (
                    <p className="role-context">{role.team_context}</p>
                  )}
                  <p className="role-jd" title={role.jd_text}>
                    {role.jd_text.length > 200
                      ? `${role.jd_text.slice(0, 200)}…`
                      : role.jd_text}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      {selectedRoleId && (
        <section className="card">
          <h2>
            {selectedRole
              ? `Role: ${selectedRole.title}`
              : "Role candidates"}
          </h2>
          <p className="section-description">
            {selectedRole
              ? `Location: ${selectedRole.location ?? "N/A"}${
                  selectedRole.team_context
                    ? ` · ${selectedRole.team_context}`
                    : ""
                }`
              : "View and manage candidates attached to this role."}
          </p>

          {candidateError && (
            <div className="alert alert-error">{candidateError}</div>
          )}

          <form className="form" onSubmit={handleCreateCandidate}>
            <div className="field-grid">
              <label className="field">
                <span>Candidate name *</span>
                <input
                  type="text"
                  name="name"
                  value={candidateForm.name}
                  onChange={handleCandidateChange}
                  placeholder="e.g. Priya Sharma"
                />
              </label>
              <label className="field">
                <span>Email (optional)</span>
                <input
                  type="email"
                  name="email"
                  value={candidateForm.email}
                  onChange={handleCandidateChange}
                  placeholder="e.g. priya@example.com"
                />
              </label>
              <label className="field">
                <span>Years of experience (optional)</span>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  name="years_experience"
                  value={candidateForm.years_experience}
                  onChange={handleCandidateChange}
                  placeholder="e.g. 5"
                />
              </label>
              <label className="field">
                <span>Source (optional)</span>
                <input
                  type="text"
                  name="source"
                  value={candidateForm.source}
                  onChange={handleCandidateChange}
                  placeholder="e.g. LinkedIn, Referral"
                />
              </label>
            </div>

            <div className="field">
              <span>Resume *</span>
              <input
                type="file"
                accept=".pdf,.doc,.docx"
                onChange={handleCandidateFileChange}
              />
            </div>

            <button type="submit" className="primary-btn">
              Add candidate to role
            </button>
          </form>

          <div className="bulk-upload">
            <h3 className="bulk-title">Bulk upload candidates</h3>
            <div className="bulk-mode-switch">
              <button
                type="button"
                className={`ghost-btn ${bulkMode === "csv" ? "mode-active" : ""}`}
                onClick={() => setBulkMode("csv")}
              >
                CSV + resumes
              </button>
              <button
                type="button"
                className={`ghost-btn ${
                  bulkMode === "resumes" ? "mode-active" : ""
                }`}
                onClick={() => setBulkMode("resumes")}
              >
                Resumes only
              </button>
            </div>
            {bulkMode === "csv" ? (
              <p className="bulk-help">
                Upload a CSV and/or resumes. CSV columns: <code>name</code>,{" "}
                <code>email</code>, <code>source</code>,{" "}
                <code>years_experience</code>, <code>resume_filename</code>.
                Filenames in <code>resume_filename</code> should match the
                uploaded resume names.
              </p>
            ) : (
              <p className="bulk-help">
                Upload only resume files. The app will infer candidate names from
                file names and add them to this role for ranking.
              </p>
            )}
            <form className="form" onSubmit={handleBulkUpload}>
              <div className="field-grid">
                {bulkMode === "csv" && (
                  <label className="field">
                    <span>CSV file (optional)</span>
                    <input
                      type="file"
                      accept=".csv"
                      onChange={handleBulkCsvChange}
                    />
                  </label>
                )}
                <label className="field">
                  <span>
                    {bulkMode === "csv"
                      ? "Resume files (optional, multiple)"
                      : "Resume files (multiple) *"}
                  </span>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.doc,.docx"
                    onChange={handleBulkResumesChange}
                  />
                </label>
              </div>
              <button
                type="submit"
                className="primary-btn"
                disabled={bulkUploading}
              >
                {bulkUploading
                  ? "Uploading…"
                  : bulkMode === "csv"
                    ? "Upload candidates"
                    : "Upload resumes and rank"}
              </button>
            </form>
            {bulkErrors.length > 0 && (
              <div className="bulk-errors">
                <h4>Bulk upload notes</h4>
                <ul>
                  {bulkErrors.map((err) => (
                    <li key={`${err.row_number}-${err.error}`}>
                      <strong>Row {err.row_number}</strong>
                      {err.name ? ` (${err.name})` : ""}: {err.error}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div style={{ marginTop: "1rem" }}>
            <h3 style={{ margin: "0 0 0.4rem", fontSize: "0.98rem" }}>
              Candidates for this role
            </h3>
            <p className="section-description" style={{ marginBottom: "0.6rem" }}>
              Run evaluation, review ranked candidates, then download the complete list.
            </p>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "0.75rem",
                marginBottom: "0.75rem",
                alignItems: "center"
              }}
            >
              <button
                type="button"
                className="primary-btn"
                onClick={handleFetchAiScores}
                disabled={loadingAi || candidates.length === 0}
              >
                {loadingAi ? "Evaluating with AI…" : "Run AI evaluation"}
              </button>
              <button
                type="button"
                className="ghost-btn"
                onClick={handleDownloadEvaluatedCsv}
                disabled={!hasEvaluations}
              >
                Download evaluated list (CSV)
              </button>
              {aiError && (
                <span className="inline-error">{aiError}</span>
              )}
              <div className="filter-group">
                <label>
                  <span>Status</span>
                  <select
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(
                        e.target.value as
                          | "all"
                          | "under_review"
                          | "shortlisted"
                          | "rejected"
                      );
                      setPage(1);
                    }}
                  >
                    <option value="all">All</option>
                    <option value="under_review">Under review</option>
                    <option value="shortlisted">Shortlisted</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </label>
                <label>
                  <span>AI tag</span>
                  <select
                    value={tagFilter}
                    onChange={(e) => {
                      setTagFilter(
                        e.target.value as
                          | "all"
                          | "no"
                          | "hire"
                          | "must hire"
                          | "okay okay"
                      );
                      setPage(1);
                    }}
                  >
                    <option value="all">All</option>
                    <option value="must hire">Must hire</option>
                    <option value="hire">Hire</option>
                    <option value="okay okay">Okay okay</option>
                    <option value="no">No</option>
                  </select>
                </label>
                <label>
                  <span>Sort by</span>
                  <select
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(
                        e.target.value as "applied_on" | "ai_score"
                      )
                    }
                  >
                    <option value="ai_score">AI score</option>
                    <option value="applied_on">Applied date</option>
                  </select>
                </label>
                <label>
                  <span>Direction</span>
                  <select
                    value={sortDir}
                    onChange={(e) =>
                      setSortDir(e.target.value as "asc" | "desc")
                    }
                  >
                    <option value="desc">Desc</option>
                    <option value="asc">Asc</option>
                  </select>
                </label>
              </div>
            </div>
            {loadingCandidates ? (
              <p className="empty-state">Loading candidates…</p>
            ) : candidates.length === 0 ? (
              <p className="empty-state">
                No candidates attached yet. Add one above or later connect a
                bulk upload.
              </p>
            ) : (
              <table className="candidate-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Source</th>
                    <th>Applied on</th>
                    <th>Resume</th>
                    <th>AI score (0–5)</th>
                    <th>AI tag</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() =>
                        setSelectedCandidateForDetails((prev) =>
                          prev === c.id ? null : c.id
                        )
                      }
                      style={{ cursor: "pointer" }}
                    >
                      <td>{c.name}</td>
                      <td>{c.source ?? "—"}</td>
                      <td>
                        {c.applied_on
                          ? new Date(c.applied_on).toLocaleDateString()
                          : "—"}
                      </td>
                      <td>{c.resume_filename ?? "—"}</td>
                      <td>
                        {aiScores[c.id]
                          ? aiScores[c.id].rating_5.toFixed(1)
                          : "—"}
                      </td>
                      <td>{aiScores[c.id]?.ai_tag ?? "—"}</td>
                      <td>
                        <select
                          className="status-select"
                          value={c.status ?? "under_review"}
                          onChange={(e) => handleStatusChange(e, c.id)}
                        >
                          <option value="under_review">Under review</option>
                          <option value="shortlisted">Shortlisted</option>
                          <option value="rejected">Rejected</option>
                        </select>
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="ghost-btn"
                          onClick={(e) => handleRemoveClick(e, c.id)}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {filteredAndSortedCandidates.length > pageSize && (
              <div className="pagination-bar">
                <button
                  type="button"
                  className="ghost-btn"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <span className="pagination-info">
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  type="button"
                  className="ghost-btn"
                  disabled={currentPage >= totalPages}
                  onClick={() =>
                    setPage((p) => Math.min(totalPages, p + 1))
                  }
                >
                  Next
                </button>
              </div>
            )}
            {selectedCandidateForDetails !== null &&
              aiScores[selectedCandidateForDetails] && (
                <div className="ai-details">
                  <h4>
                    Candidate detail –{" "}
                    {
                      candidates.find(
                        (c) => c.id === selectedCandidateForDetails
                      )?.name
                    }
                  </h4>
                  <p className="ai-summary-line">
                    <span>
                      Score:{" "}
                      {aiScores[
                        selectedCandidateForDetails
                      ].rating_5.toFixed(1)}{" "}
                      / 5
                    </span>
                    <span>
                      Tag:{" "}
                      {aiScores[selectedCandidateForDetails].ai_tag ||
                        "—"}
                    </span>
                    <span>
                      Status:{" "}
                      {candidates.find(
                        (c) => c.id === selectedCandidateForDetails
                      )?.status ?? "under_review"}
                    </span>
                  </p>
                  <ul>
                    {aiScores[selectedCandidateForDetails].summary_points.map(
                      (point, idx) => (
                        <li key={idx}>{point}</li>
                      )
                    )}
                  </ul>
                  <div className="resume-snippet">
                    <h5>Resume snippet</h5>
                    <p>
                      {(
                        candidates.find(
                          (c) => c.id === selectedCandidateForDetails
                        )?.resume_text ?? ""
                      )
                        .slice(0, 600)
                        .trim() || "No resume text available."}
                      {(
                        candidates.find(
                          (c) => c.id === selectedCandidateForDetails
                        )?.resume_text ?? ""
                      ).length > 600 && " …"}
                    </p>
                  </div>
                </div>
              )}
          </div>
        </section>
      )}

      <footer className="app-footer">
        <span>Draft MVP UI – React + Vite + FastAPI backend</span>
      </footer>
    </div>
  );
};

export default App;

