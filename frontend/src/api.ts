const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";

export type Role = {
  id: number;
  title: string;
  jd_text: string;
  must_have_skills?: string[];
  nice_to_have_skills?: string[];
  min_experience_years?: number | null;
  max_experience_years?: number | null;
  location?: string | null;
  team_context?: string | null;
};

export type Candidate = {
  id: number;
  name: string;
  email?: string | null;
  phone?: string | null;
  current_title?: string | null;
  current_company?: string | null;
  years_experience?: number | null;
  location?: string | null;
  source?: string | null;
  resume_filename?: string | null;
  applied_on?: string; // ISO string from backend
  resume_text?: string | null;
  status?: "under_review" | "shortlisted" | "rejected";
};

export type CandidateScore = {
  candidate_id: number;
  role_id: number;
  overall_score: number;
  rating_5: number;
  ai_tag: string;
  skills_score?: number | null;
  experience_score?: number | null;
  domain_score?: number | null;
  soft_skills_score?: number | null;
  summary_points: string[];
  risks?: string[];
};

export type BulkUploadError = {
  row_number: number;
  name?: string | null;
  error: string;
};

export type BulkUploadResponse = {
  created: Candidate[];
  errors: BulkUploadError[];
};

export async function pingHealth(): Promise<string> {
  const res = await fetch(`${API_BASE_URL}/health`);
  if (!res.ok) {
    throw new Error("Health check failed");
  }
  const data = (await res.json()) as { status: string };
  return data.status;
}

export type CreateRolePayload = {
  title: string;
  jd_text: string;
  must_have_skills?: string[];
  nice_to_have_skills?: string[];
  min_experience_years?: number | null;
  max_experience_years?: number | null;
  location?: string | null;
  team_context?: string | null;
};

export async function createRole(payload: CreateRolePayload): Promise<Role> {
  const res = await fetch(`${API_BASE_URL}/roles`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    throw new Error("Failed to create role");
  }
  return (await res.json()) as Role;
}

export async function listRoles(): Promise<Role[]> {
  const res = await fetch(`${API_BASE_URL}/roles`);
  if (!res.ok) {
    throw new Error("Failed to fetch roles");
  }
  return (await res.json()) as Role[];
}

export type CreateCandidatePayload = {
  name: string;
  email?: string | null;
  phone?: string | null;
  current_title?: string | null;
  current_company?: string | null;
  years_experience?: number | null;
  location?: string | null;
  source?: string | null;
};

export async function listCandidates(roleId: number): Promise<Candidate[]> {
  const res = await fetch(`${API_BASE_URL}/roles/${roleId}/candidates`);
  if (!res.ok) {
    throw new Error("Failed to fetch candidates");
  }
  return (await res.json()) as Candidate[];
}

export async function createCandidate(
  roleId: number,
  payload: CreateCandidatePayload
): Promise<Candidate> {
  const res = await fetch(`${API_BASE_URL}/roles/${roleId}/candidates`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    throw new Error("Failed to create candidate");
  }
  return (await res.json()) as Candidate;
}

export async function deleteCandidate(
  roleId: number,
  candidateId: number
): Promise<void> {
  const res = await fetch(
    `${API_BASE_URL}/roles/${roleId}/candidates/${candidateId}`,
    {
      method: "DELETE"
    }
  );
  if (!res.ok) {
    throw new Error("Failed to delete candidate");
  }
}

export async function createCandidateWithResume(
  roleId: number,
  formData: FormData
): Promise<Candidate> {
  const res = await fetch(
    `${API_BASE_URL}/roles/${roleId}/candidates/upload`,
    {
      method: "POST",
      body: formData
    }
  );
  if (!res.ok) {
    throw new Error("Failed to create candidate with resume");
  }
  return (await res.json()) as Candidate;
}

export async function bulkCreateCandidates(
  roleId: number,
  formData: FormData
): Promise<BulkUploadResponse> {
  const res = await fetch(
    `${API_BASE_URL}/roles/${roleId}/candidates/bulk`,
    {
      method: "POST",
      body: formData
    }
  );
  if (!res.ok) {
    throw new Error("Failed to bulk create candidates");
  }
  return (await res.json()) as BulkUploadResponse;
}

export async function updateCandidateStatus(
  roleId: number,
  candidateId: number,
  status: "under_review" | "shortlisted" | "rejected"
): Promise<Candidate> {
  const res = await fetch(
    `${API_BASE_URL}/roles/${roleId}/candidates/${candidateId}/status`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ status })
    }
  );
  if (!res.ok) {
    throw new Error("Failed to update candidate status");
  }
  return (await res.json()) as Candidate;
}

export async function fetchCandidateScores(
  roleId: number
): Promise<CandidateScore[]> {
  const res = await fetch(
    `${API_BASE_URL}/roles/${roleId}/ranked-candidates`
  );
  if (!res.ok) {
    throw new Error("Failed to fetch AI scores");
  }
  return (await res.json()) as CandidateScore[];
}


