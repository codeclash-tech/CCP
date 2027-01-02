import api, {
  getFreshAccessToken,
  getFreshAccessTokenForDesktopSubmission,
} from "./api";
import {
  executeQuestionTestCasesLocally,
  submitQuestionLocally,
} from "./localExecutionService";
import { generateReferenceOutputs } from "./referenceOutputService";
import { API_BASE_URL } from "../utils/constants";

export const generateStarterCode = (
  functionSignature,
  starterCodeByLanguage,
  language,
  signature,
) => {
  return api
    .post("/battle-rooms/authoring/generate-starter", {
      functionSignature,
      signature,
      starterCodeByLanguage,
      language,
    })
    .then((res) => res.data);
};

export const generateExpectedOutputs = (question) => {
  const desktopBridge =
    typeof window !== "undefined" ? window.codeClashDesktop : undefined;
  return generateReferenceOutputs(
    question,
    desktopBridge,
    (payload) =>
      api
        .post("/battle-rooms/authoring/generate-outputs", { question: payload })
        .then((res) => res.data),
  );
};

export const validateQuestion = (question) => {
  return api
    .post("/battle-rooms/authoring/validate", { question })
    .then((res) => res.data);
};

/**
 * Generate canonical signature + language previews from structured input.
 * @param {string} name  - function name
 * @param {string} returnType - canonical return type
 * @param {Array<{name: string, type: string}>} parameters
 * @returns {Promise<{signature: Object, signaturePreview: Object, functionName: string, returnType: string, parameters: Array}>}
 */
export const generateSignature = (name, returnType, parameters) => {
  return api
    .post("/battle-rooms/authoring/generate-signature", {
      name,
      returnType,
      parameters,
    })
    .then((res) => res.data);
};

/**
 * Create a battle room (existing endpoint, unchanged).
 */
export const createRoom = (roomData) =>
  api.post("/battle-rooms/create", roomData).then((r) => r.data);

export const getRoomForEdit = (roomCode) =>
  api.get(`/battle-rooms/${roomCode}/edit`).then((r) => r.data);

export const updateRoom = (roomCode, roomData) =>
  api.put(`/battle-rooms/${roomCode}`, roomData).then((r) => r.data);

export const updateRoomAllowlist = (roomCode, accessData) =>
  api.put(`/battle-rooms/${roomCode}/allowlist`, accessData).then((r) => r.data);

export const startRoom = (roomCode) =>
  api.post(`/battle-rooms/${roomCode}/start`).then((r) => r.data);

export const getRoomByCode = (roomCode) =>
  api.get(`/battle-rooms/${roomCode}`).then((r) => r.data);

export const getRoomJoinInfo = (roomCode) =>
  api.get(`/battle-rooms/${roomCode}/join-info`).then((r) => r.data);

export function connectRoomLeaderboard(roomCode, { onData, onError, onOpen }) {
  const socketUrl = new URL(API_BASE_URL);
  socketUrl.protocol = socketUrl.protocol === "https:" ? "wss:" : "ws:";
  socketUrl.pathname = `${socketUrl.pathname.replace(/\/+$/, "")}/battle-rooms/leaderboard-live`;
  let socket = null;
  let disposed = false;
  let reportedError = false;
  let retryDelay = 1000;
  let retryTimer = null;
  const reportError = (error) => {
    if (disposed || reportedError) return;
    reportedError = true;
    onError?.(error);
  };

  const retry = () => {
    if (disposed || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      openConnection();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 30000);
  };

  const openConnection = async () => {
    let token;
    try {
      token = await getFreshAccessToken();
    } catch (error) {
      reportError(error);
      retry();
      return;
    }
    if (disposed) return;
    if (typeof WebSocket !== "function") {
      reportError(new Error("WebSocket is not available in this environment."));
      return;
    }
    try {
      socket = new WebSocket(socketUrl);
    } catch (error) {
      reportError(error);
      retry();
      return;
    }
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ type: "authenticate", roomCode, token }));
      onOpen?.();
    });
    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        reportError(new Error("Received an invalid live leaderboard update."));
        socket.close(1002, "Invalid leaderboard update");
        return;
      }
      if (message.type === "leaderboard") {
        reportedError = false;
        retryDelay = 1000;
        onData?.(message.data);
      } else if (message.type === "error") {
        reportError(new Error(message.message));
      }
    });
    socket.addEventListener("error", () => {
      reportError(new Error("Live leaderboard connection failed."));
    });
    socket.addEventListener("close", () => {
      if (disposed) return;
      reportError(new Error("Live leaderboard disconnected."));
      retry();
    });
  };

  openConnection();

  return () => {
    disposed = true;
    clearTimeout(retryTimer);
    socket?.close();
  };
}

export const joinRoom = (roomCode, participant = {}) =>
  api
    .post("/battle-rooms/join", {
      roomCode,
      participantName: participant.participantName,
      memberNames: participant.memberNames,
      nickname: participant.nickname,
      teamName: participant.teamName,
      teammateNames: participant.teammateNames,
    })
    .then((r) => r.data);

// Run requests execute code synchronously; submission requests only persist and
// queue authoritative verification, so they use a short acknowledgement timeout.
const EXECUTION_TIMEOUT = 120000;
const SUBMISSION_TIMEOUT = 15000;

export const submitSolution = async ({
  roomCode,
  questionId,
  code,
  language,
  question,
}) => {
  const isDesktop =
    typeof window !== "undefined" &&
    typeof window.codeClashDesktop?.assessment?.submit === "function";

  if (isDesktop) {
    return submitQuestionLocally({
      apiBaseUrl: API_BASE_URL,
      accessToken: await getFreshAccessTokenForDesktopSubmission(),
      roomCode,
      questionId,
      question,
      code,
      language,
    });
  }

  return api
    .post(
      `/battle-rooms/${roomCode}/submit`,
      { questionId, code, language },
      { timeout: SUBMISSION_TIMEOUT },
    )
    .then((r) => r.data);
};

export const runSolution = ({ roomCode, questionId, code, language, question }) => {
  if (
    typeof window !== "undefined" &&
    typeof window.codeClashDesktop?.engine?.execute === "function"
  ) {
    return api
      .post(`/battle-rooms/${roomCode}/run-attempt`, { questionId })
      .then(() => executeQuestionTestCasesLocally({ question, code, language }));
  }

  return api
    .post(
      `/battle-rooms/${roomCode}/run`,
      { questionId, code, language },
      { timeout: EXECUTION_TIMEOUT },
    )
    .then((r) => r.data);
};

export const getRoomLeaderboard = (roomCode) =>
  api.get(`/battle-rooms/${roomCode}/leaderboard`).then((r) => r.data);

export const downloadRoomResultsExcel = (roomCode) =>
  api
    .get(`/battle-rooms/${roomCode}/report/excel`, { responseType: "blob" })
    .then((r) => r.data);

export const getUserResult = (roomCode) =>
  api.get(`/battle-rooms/${roomCode}/my-result`).then((r) => r.data);

export const closeRoom = (roomCode) =>
  api.post(`/battle-rooms/${roomCode}/close`).then((r) => r.data);

export const getRoomResultDelivery = (roomCode) =>
  api.get(`/battle-rooms/${roomCode}/result-delivery`).then((r) => r.data);

export const retryRoomResultDelivery = (roomCode) =>
  api
    .post(`/battle-rooms/${roomCode}/result-delivery/retry`)
    .then((r) => r.data);

export const deleteRoom = (roomCode) =>
  api.delete(`/battle-rooms/${roomCode}`).then((r) => r.data);

export const shareKey = (roomCode) =>
  api.post(`/battle-rooms/${roomCode}/share-key`).then((r) => r.data);

export const getMyRooms = () =>
  api.get("/battle-rooms/my-rooms").then((r) => r.data);

export const getJoinedRooms = () =>
  api.get("/battle-rooms/joined-rooms").then((r) => r.data);

export const getDiscoverableRooms = () =>
  api.get("/battle-rooms/discoverable").then((r) => r.data);

export const disqualifySubmission = (roomCode, data) =>
  api.post(`/battle-rooms/${roomCode}/disqualify`, data).then((r) => r.data);

export const endTest = (roomCode) =>
  api
    .post(`/battle-rooms/${roomCode}/end`, {}, { timeout: EXECUTION_TIMEOUT })
    .then((r) => r.data);

export { disqualifySubmission as disqualifyRoomSubmission };
