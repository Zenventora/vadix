import { getZenVentoraAccount } from "./zenventora-account";

const FUNCTION_URL = "https://zcqncbdfurhlnspzziyd.supabase.co/functions/v1/vadix-customer-approvals";

export type CustomerSite = {
  id: string;
  customer_name: string;
  customer_email: string;
  website_url: string;
  provider: "github" | "gitlab";
  repository_owner: string;
  repository_name: string;
  repository_branch: string;
  project_root: string;
};

export type ApprovalRequest = {
  id: string;
  site_id: string;
  customer_name: string;
  customer_email: string;
  website_url: string;
  snapshot: { files: Array<{ path: string; content: string }> };
  status: "pending" | "in_review" | "approved" | "rejected" | "published";
  submitted_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
  admin_notes: string | null;
};

type FunctionResponse<T> = T & { error?: string };

export async function customerApprovals<T = Record<string, unknown>>(
  action: string,
  payload: Record<string, unknown> = {}
): Promise<T> {
  const account = await getZenVentoraAccount();
  const token = account.getAccessToken();
  if (!token) throw new Error("Your ZenVentora account session has expired. Please sign in again.");

  const response = await fetch(FUNCTION_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token
    },
    body: JSON.stringify({ action, ...payload })
  });

  const result = await response.json().catch(() => ({})) as FunctionResponse<T>;
  if (!response.ok) throw new Error(result.error || "VADIX approval service request failed.");
  return result;
}

export async function getCustomerSites() {
  return customerApprovals<{ sites: CustomerSite[] }>("customer-sites");
}

export async function getAdminApprovalRequests() {
  return customerApprovals<{ requests: ApprovalRequest[] }>("admin-list");
}

export async function updateApprovalRequest(
  request_id: string,
  status: "in_review" | "approved" | "rejected",
  admin_notes = ""
) {
  return customerApprovals<{ request: ApprovalRequest }>("admin-update", {
    request_id,
    status,
    admin_notes
  });
}
