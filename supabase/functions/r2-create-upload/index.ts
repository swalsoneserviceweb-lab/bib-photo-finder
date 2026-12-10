import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { S3Client, PutObjectCommand } from "npm:@aws-sdk/client-s3@3.750.0";
import { getSignedUrl } from "npm:@aws-sdk/s3-request-presigner@3.750.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function safeFilename(value: string) {
  const cleaned = value
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 100);
  return cleaned || "photo";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed." });

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return json(401, { error: "Sign in is required." });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const accountId = Deno.env.get("R2_ACCOUNT_ID");
    const accessKeyId = Deno.env.get("R2_ACCESS_KEY_ID");
    const secretAccessKey = Deno.env.get("R2_SECRET_ACCESS_KEY");
    const bucketName = Deno.env.get("R2_BUCKET_NAME");
    const endpoint = Deno.env.get("R2_ENDPOINT");

    if (!supabaseUrl || !supabaseAnonKey || !accountId || !accessKeyId ||
      !secretAccessKey || !bucketName || !endpoint) {
      return json(500, { error: "Server configuration is incomplete. Check Supabase and R2 function secrets." });
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userError } = await supabase.auth.getUser(authorization.slice("Bearer ".length));
    if (userError || !userData.user) return json(401, { error: "Your session is invalid or expired. Please sign in again." });

    const body = await req.json();
    const eventId = String(body.eventId || "");
    const batchId = String(body.batchId || "");
    const fileName = String(body.fileName || "");
    const contentType = String(body.contentType || "");
    const fileSize = Number(body.fileSize || 0);

    if (!eventId || !batchId || !fileName || !contentType || !Number.isFinite(fileSize)) {
      return json(400, { error: "Event, batch, filename, content type, and file size are required." });
    }
    const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/avif", "image/gif"]);\n    if (!allowedTypes.has(contentType.toLowerCase())) return json(415, { error: "Use a JPEG, PNG, WebP, HEIC, HEIF, AVIF, or GIF photo." });
    if (fileSize <= 0 || fileSize > 20 * 1024 * 1024) {
      return json(413, { error: "Each photo must be smaller than or equal to 20 MB." });
    }

    const { data: event, error: eventError } = await supabase
      .from("events")
      .select("id, organizer_id")
      .eq("id", eventId)
      .maybeSingle();
    if (eventError || !event) return json(404, { error: "Event not found or access denied." });

    const { data: membership, error: membershipError } = await supabase
      .from("organizer_members")
      .select("organizer_id")
      .eq("organizer_id", event.organizer_id)
      .eq("user_id", userData.user.id)
      .maybeSingle();
    if (membershipError || !membership) return json(403, { error: "You are not authorized to upload photos for this event." });

    const { data: batch, error: batchError } = await supabase
      .from("photo_import_batches")
      .select("id, event_id, status")
      .eq("id", batchId)
      .eq("event_id", eventId)
      .maybeSingle();
    if (batchError || !batch) return json(404, { error: "Import batch not found for this event." });
    if (!["pending", "processing"].includes(batch.status)) {
      return json(409, { error: "This import batch is paused or closed. Resume it before uploading." });
    }

    const extension = fileName.includes(".") ? fileName.split(".").pop()!.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) : "";
    const key = `${eventId}/${batchId}/${crypto.randomUUID()}-${safeFilename(fileName)}${extension ? "" : ""}`;

    const s3 = new S3Client({
      region: "auto",
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
    const command = new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      ContentType: contentType,
      CacheControl: "public, max-age=31536000, immutable",
    });
    const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 300 });

    return json(200, {
      uploadUrl,
      storageKey: key,
      bucket: bucketName,
      expiresIn: 300,
      maxFileSizeBytes: 20 * 1024 * 1024,
    });
  } catch (error) {
    console.error("r2-create-upload error:", error);
    return json(500, { error: "Could not prepare the secure photo upload. Check the function logs." });
  }
});
