import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { S3Client, GetObjectCommand } from "npm:@aws-sdk/client-s3@3.750.0";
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed." });

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return json(401, { error: "Sign in is required." });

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
    const token = authorization.slice("Bearer ".length);
    const { data: userData, error: userError } = await supabase.auth.getUser(token);
    if (userError || !userData.user) return json(401, { error: "Your session is invalid or expired. Please sign in again." });

    const body = await req.json();
    const eventId = String(body.eventId || "");
    const photoId = String(body.photoId || "");
    if (!eventId || !photoId) return json(400, { error: "Event ID and photo ID are required." });

    const { data: event, error: eventError } = await supabase
      .from("events").select("id, organizer_id").eq("id", eventId).maybeSingle();
    if (eventError || !event) return json(404, { error: "Event not found or access denied." });

    const { data: membership, error: membershipError } = await supabase
      .from("organizer_members").select("organizer_id")
      .eq("organizer_id", event.organizer_id).eq("user_id", userData.user.id).maybeSingle();
    if (membershipError || !membership) return json(403, { error: "You are not authorized to access photos for this event." });

    const { data: photo, error: photoError } = await supabase
      .from("event_photos")
      .select("id, event_id, storage_key, mime_type")
      .eq("id", photoId).eq("event_id", eventId).maybeSingle();
    if (photoError || !photo) return json(404, { error: "Photo record not found or access denied." });

    const s3 = new S3Client({
      region: "auto",
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
    const command = new GetObjectCommand({
      Bucket: bucketName,
      Key: photo.storage_key,
      ResponseContentType: photo.mime_type || "application/octet-stream",
      ResponseCacheControl: "private, max-age=60",
    });
    const downloadUrl = await getSignedUrl(s3, command, { expiresIn: 300 });
    return json(200, { downloadUrl, expiresIn: 300 });
  } catch (error) {
    console.error("r2-create-download error:", error);
    return json(500, { error: "Could not prepare the secure photo download. Check the function logs." });
  }
});
