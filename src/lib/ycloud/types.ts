// Tipos mínimos de YCloud (https://docs.ycloud.com/en/api-reference). Solo lo que usamos.

export type YCloudEventEnvelope = {
  id: string;
  type: string;
  apiVersion?: string;
  createTime?: string;
  whatsappInboundMessage?: YCloudInboundMessage;
  whatsappMessage?: YCloudMessage;
  whatsappTemplate?: YCloudTemplate;
};

export type YCloudMedia = { id?: string; link?: string; caption?: string; filename?: string; mime_type?: string; sha256?: string };

export type YCloudInboundMessage = {
  id: string;
  wamid: string;
  wabaId?: string;
  from: string;
  to: string;
  sendTime?: string;
  type: string;
  customerProfile?: { name?: string };
  text?: { body: string };
  image?: YCloudMedia;
  audio?: YCloudMedia;
  video?: YCloudMedia;
  document?: YCloudMedia;
  sticker?: YCloudMedia;
  interactive?: {
    type: "button_reply" | "list_reply" | string;
    button_reply?: { id: string; title: string };
    list_reply?: { id: string; title: string; description?: string };
  };
  button?: { payload?: string; text?: string };
  reaction?: { message_id: string; emoji?: string };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  context?: { from?: string; id?: string };
};

export type YCloudMessage = {
  id: string;
  wamid?: string;
  wabaId?: string;
  from: string;
  to: string;
  type: string;
  status?: "accepted" | "sent" | "delivered" | "read" | "failed" | string;
  externalId?: string;
  errorCode?: string;
  errorMessage?: string;
  whatsappApiError?: { code?: number; message?: string };
  sendTime?: string;
  text?: { body: string };
  image?: YCloudMedia;
  audio?: YCloudMedia;
  video?: YCloudMedia;
  document?: YCloudMedia;
};

export type YCloudTemplate = {
  id?: string;
  officialTemplateId?: string;
  wabaId?: string;
  name: string;
  language: string;
  category?: string;
  status: string;
  reason?: string;
  statusUpdateEvent?: string;
};

/** Cuerpo de envío (sin from/to). */
export type YCloudSendBody =
  | { type: "text"; text: { body: string; preview_url?: boolean } }
  | { type: "image"; image: { link?: string; id?: string; caption?: string } }
  | { type: "document"; document: { link?: string; id?: string; filename?: string; caption?: string } }
  | { type: "audio"; audio: { link?: string; id?: string } }
  | { type: "video"; video: { link?: string; id?: string; caption?: string } }
  | {
      type: "interactive";
      interactive: {
        type: "button";
        body: { text: string };
        footer?: { text: string };
        action: { buttons: { type: "reply"; reply: { id: string; title: string } }[] };
      };
    }
  | {
      type: "template";
      template: {
        name: string;
        language: { code: string; policy?: "deterministic" };
        components?: { type: "body" | "header" | "button"; sub_type?: string; index?: string; parameters: { type: "text"; text: string }[] }[];
      };
    };
