<!--
    TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
    Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
    TrueGlide : préparer la carte hors ligne, depuis le tableau de bord (récolte, fichier carte).
-->
<template>
    <UiBox :title="$t('tfOfflineTitle')">
        <p v-if="offline" class="text-sm">{{ msg("tfOfflineConnected", [label, date]) }}</p>
        <p v-else class="text-sm">{{ $t("tfOfflineHarvestHelp") }}</p>
        <template v-if="!offline && writes">
            <p v-if="check.ok && portsProblem" class="text-sm mt-2 font-semibold text-(--error-700)">
                {{ msg("tfOfflinePortsRefused", [portsProblem]) }}
            </p>
            <p v-else-if="check.ok" class="text-sm mt-2 font-semibold">{{ msg("tfOfflinePending", [writes]) }}</p>
            <p v-else class="text-sm mt-2">
                {{
                    check.reason === "profil"
                        ? msg("tfOfflineOtherProfile", [writes, profileText])
                        : msg(check.reason === "carte" ? "tfOfflineOtherBoard" : "tfOfflineOtherFirmware", [
                              writes,
                              label,
                          ])
                }}
            </p>
        </template>
        <div class="flex flex-wrap gap-2 mt-3">
            <UButton
                v-if="!offline && writes && check.ok && !portsProblem"
                :disabled="state.sending || state.running"
                size="sm"
                color="warning"
                @click="sendNow"
            >
                {{ $t("tfOfflineSend") }}
            </UButton>
            <UButton v-if="!offline" :disabled="state.running || state.sending" size="sm" @click="start">
                {{ $t("tfOfflineHarvest") }}
            </UButton>
            <UButton v-if="board" color="neutral" variant="soft" size="sm" @click="download">
                {{ $t("tfOfflineDownload") }}
            </UButton>
        </div>
        <TrueGlidePreparedLists v-if="board" :rec="board" :locked="offline || state.running || state.sending" />
        <!-- TrueGlide: the offline boards kept in this browser (at most MAX_BOARDS, 6) -->
        <div v-if="boards.length" class="mt-3 text-sm">
            <p class="font-semibold">{{ msg("tfOfflineKept", [boards.length, MAX_BOARDS, storedMb]) }}</p>
            <ul class="mt-1">
                <li v-for="b in boards" :key="b.index" class="flex flex-wrap items-center gap-2 py-0.5">
                    <span :class="{ 'font-semibold': b.index === boardIndex }">{{ boardLabel(b.rec) }}</span>
                    <span class="opacity-70">{{ msg("tfOfflineKeptLine", [dateOf(b.rec), pendingCount(b.rec)]) }}</span>
                    <UButton
                        size="xs"
                        color="error"
                        variant="soft"
                        :disabled="offline || state.running || state.sending"
                        @click="remove(b)"
                    >
                        {{ $t("tfOfflineRemove") }}
                    </UButton>
                </li>
            </ul>
        </div>
        <!-- TrueGlide (audit du 06/11/2026) : sauvegardes faites avant chaque envoi, gardées aussi dans le navigateur -->
        <div v-if="backups.length" class="mt-3 text-sm">
            <p class="font-semibold">{{ msg("tfBackupsKept", [backups.length]) }}</p>
            <ul class="mt-1">
                <li v-for="b in backups" :key="b.file" class="flex flex-wrap items-center gap-2 py-0.5">
                    <span>{{ b.file }}</span>
                    <UButton size="xs" variant="soft" @click="downloadKeptBackup(b)">
                        {{ $t("tfBackupDownload") }}
                    </UButton>
                </li>
            </ul>
        </div>
    </UiBox>
</template>

<script setup>
import { askConfirm, tellUser } from "@/js/trueglide/ask";
import { escSummary } from "@/js/trueglide/offline/esc_link.js";
import {
    backupBeforeWrite,
    downloadKeptBackup,
    keptBackups,
    riskyQuestion,
    runPendingVerification,
    verificationMessage,
} from "@/js/trueglide/write_guard.js";
import { computed, onMounted } from "vue";
import { i18n } from "@/js/localization";
import UiBox from "@/components/elements/UiBox.vue";
import TrueGlidePreparedLists from "./TrueGlidePreparedLists.vue";
import { estRadio, lignesLisibles, listeACorriger } from "@/js/trueglide/offline/a_corriger.js";
import { useConnectionStore } from "@/stores/connection";
import { OFFLINE_PATH } from "@/js/protocols/OfflineBoardSerial.js";
import {
    MAX_BOARDS,
    boardLabel,
    findBoardIndex,
    listBoards,
    storedBytes,
    placeFor,
    removeBoard,
} from "@/js/trueglide/offline/store.js";
import { pendingCount } from "@/js/trueglide/offline/nombre.js";
import { dayStamp } from "@/js/trueglide/horodatage.js";
import DeviceHandler from "@/js/device_handler";
import { boardChanged } from "@/js/trueglide/offline/harvest_state.js";
import { offlineState as state } from "@/js/trueglide/offline/harvest_state.js";
import { boardIdentity, sameBoard } from "@/js/trueglide/offline/identity.js";
import { describePrepared } from "@/js/trueglide/offline/describe.js";
import { recordingSerialProblem } from "@/js/trueglide/offline/serial_rules.js";
import MSPCodes from "@/js/msp/MSPCodes";
import { useFlightControllerStore } from "@/stores/fc";
import { useDialog } from "@/composables/useDialog";

const fcStore = useFlightControllerStore();

// textes avec $1, $2… ; Vue échappe déjà le texte affiché : pas de second échappement (dates « 25/10/2026 »)
const msg = (key, args = []) =>
    i18n.getMessage(key, {
        ...Object.fromEntries(args.map((v, i) => [i + 1, v])),
        interpolation: { escapeValue: false },
    });
const connectionStore = useConnectionStore();
const offline = computed(() => connectionStore.connectedTo === OFFLINE_PATH);
const dialog = useDialog();
// texte de la carte et noms de fichier : affichés tels quels dans la fenêtre (pas de HTML)
const escapeHtml = (t) =>
    String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// Relecture en attente : une écriture enregistrée sans reconnexion automatique est relue à la connexion de la carte.
onMounted(async () => {
    if (offline.value || !connectionStore.connectionValid) {
        return;
    }
    const uid = boardIdentity(fcStore.config).uid;
    const reread = await runPendingVerification(uid);
    if (!reread) {
        // (contre-audit de 0829b0a1, E6) carte hors ligne qui attend une relecture plus prévue : attente levée, dit
        const { releaseLostReread } = await import("@/js/trueglide/offline/send.js");
        const lost = releaseLostReread(uid);
        if (lost.released || lost.storageError) {
            const why = lost.released
                ? msg("tfOfflineRereadLost")
                : msg("tfOfflineSendStorageError", [lost.storageError]);
            state.sentOk = false;
            state.sent = why;
            state.sentReread = true;
            state.version++;
            dialog.openInfo(i18n.getMessage("tfOfflineTitle"), escapeHtml(why));
        }
        return;
    }
    // TrueGlide (29/12/2026, défaut 2) : relu et tout en place : les changements gardés en attente sont effacés
    const { cutFunctionsAfterReread, settlePendingSendDetails } = await import("@/js/trueglide/offline/send.js");
    const r = await cutFunctionsAfterReread(uid, reread);
    const settle = settlePendingSendDetails(uid, r);
    // TrueGlide (22/11/2026) : chaque message dit déjà « après l'enregistrement » : pas de préfixe (texte en double)
    // TrueGlide (audit du lot 4 de b6528127, P2) : changements gardés en attente pas effacés (mémoire du navigateur
    // pleine…) : dit dans le bandeau et dans la fenêtre
    const text = [
        verificationMessage(r, r.file, msg),
        ...(r.toFix?.length ? [msg("tfToFixAfterSend", [r.toFix.join("\n")])] : []),
        ...(settle.storageError ? [msg("tfOfflineSendStorageError", [settle.storageError])] : []),
    ].join(" ");
    state.sentOk = r.verified && !r.lost && !r.mismatches?.length && !r.toFix?.length && !settle.storageError;
    state.sent = text;
    state.sentReread = true;
    state.version++;
    // TrueGlide (14/12/2026, essai TG-2612-L3, avis de l'auditeur) : plus de fenêtre bloquante du navigateur (alert) ;
    // elle figeait le Tableau de bord en pleine lecture, qui montrait « Betaflight » derrière elle. Le résultat est
    // dans le bandeau et, s'il y a un problème, dans la fenêtre du logiciel (non bloquante), seulement si la même
    // carte est encore connectée.
    const sameBoardStill =
        connectionStore.connectionValid && !offline.value && boardIdentity(fcStore.config).uid === uid;
    if (!state.sentOk && sameBoardStill) {
        dialog.openInfo(i18n.getMessage("tfOfflineTitle"), escapeHtml(text).replace(/\n/g, "<br>"));
    }
    // TrueGlide (audit du protocole ed035187) : relue plus tard, perdue ou avec écarts : la remise de la sauvegarde est
    // proposée aussi (seulement si la sauvegarde de cet envoi est encore en mémoire du logiciel)
    if (sameBoardStill) {
        const { boardBackupFor } = await import("@/js/trueglide/write_guard.js");
        await proposeRestore({ ...r, ok: r.verified }, boardBackupFor(uid, r.file));
    }
});

const backups = computed(() => {
    state.version; // dependency
    return keptBackups();
});
const boards = computed(() => {
    state.version; // dependency
    return listBoards();
});
// place prise dans le navigateur, en Mo (une décimale, « 0,1 » au moins dès qu'une carte est gardée)
const storedMb = computed(() => {
    state.version; // dependency
    const mb = storedBytes() / 1e6;
    return (mb > 0 ? Math.max(mb, 0.1) : 0).toLocaleString(undefined, { maximumFractionDigits: 1 });
});
// carte branchée : sa propre carte hors ligne (même numéro unique) ; sinon (ou hors ligne) la carte active
const boardIndex = computed(() => {
    if (!offline.value) {
        const own = findBoardIndex(boardIdentity(fcStore.config).uid);
        if (own >= 0) {
            return own;
        }
    }
    return boards.value.find((b) => b.active)?.index ?? -1;
});
const board = computed(() => boards.value.find((b) => b.index === boardIndex.value)?.rec ?? null);
const label = computed(() => boardLabel(board.value));
const dateOf = (rec) => (rec?.date ? new Date(rec.date).toLocaleString() : "?");
const writes = computed(() => pendingCount(board.value));
const check = computed(() =>
    board.value ? sameBoard(board.value.carte, boardIdentity(fcStore.config)) : { ok: false },
);
// ports que la vraie carte refuserait : pas d'envoi (la carte simulée fait tourner le vrai firmware, elle juge seule)
const portsProblem = computed(() =>
    board.value && !board.value.simulee?.commandes?.length ? recordingSerialProblem(board.value, MSPCodes) : null,
);
// profils au moment de la récolte (numérotés à partir de 1 comme dans le Configurator) ; « ? » si le fichier ne les a pas
const profileText = computed(() => {
    const c = board.value?.carte;
    const n = (v) => (Number.isInteger(v) ? v + 1 : "?");
    const battery = Number.isInteger(c?.profilBatterie) ? `, batterie ${c.profilBatterie + 1}` : "";
    return `PID ${n(c?.profil)}, rates ${n(c?.profilRate)}${battery}`;
});
const date = computed(() => (board.value?.date ? new Date(board.value.date).toLocaleString() : "?"));

async function start() {
    // la récolte remplace la carte hors ligne de ce drone (même numéro unique), sinon prend une place libre
    const place = placeFor(boardIdentity(fcStore.config).uid);
    if (place < 0) {
        await tellUser(msg("tfOfflineFull", [MAX_BOARDS]));
        return;
    }
    const replaced = boards.value.find((b) => b.index === place)?.rec;
    const pending = pendingCount(replaced);
    // changements préparés pas encore envoyés : ils seraient perdus
    if (pending && !(await askConfirm(msg("tfOfflineHarvestDiscard", [pending])))) {
        return;
    }
    const { harvest } = await import("@/js/trueglide/offline/harvest.js");
    await harvest();
}

// question avant l'envoi : le nombre, la liste de ce qui partira, et le profil de la vraie carte s'il change
function sendQuestion(tabLines = []) {
    const d = describePrepared(board.value);
    let text = msg("tfOfflineSendConfirm", [writes.value]);
    text += `\n\n${msg("tfOfflineSendList")}\n${d.lignes.join("\n")}`;
    if (d.reste) {
        text += `\n${msg("tfOfflineSendMore", [d.reste])}`;
    }
    if (d.remises.length) {
        text += `\n\n${msg("tfOfflineSendBack")}\n${d.remises.join("\n")}`;
    }
    if (tabLines.length) {
        text += `\n\n${msg("tfOfflineSendTabChanges")}\n${tabLines.join("\n")}`;
    }
    if (d.profils) {
        const parts = [];
        if (d.profils.pid !== null) {
            parts.push(msg("tfOfflineSendProfilePid", [d.profils.pid, d.profils.avant.pid]));
        }
        if (d.profils.rates !== null) {
            parts.push(msg("tfOfflineSendProfileRates", [d.profils.rates, d.profils.avant.rates]));
        }
        if (d.profils.batterie !== null && d.profils.batterie !== undefined) {
            parts.push(msg("tfOfflineSendProfileBattery", [d.profils.batterie, d.profils.avant.batterie]));
        }
        text += `\n\n${msg("tfOfflineSendProfiles", [parts.join(", ")])}`;
    }
    return text;
}

const toFixButtons = () => ({ yesText: msg("tfToFixSendAnyway"), noText: msg("tfToFixGoBack") });
function toFixQuestion(toFix) {
    const text = msg("tfToFixSendConfirm", [toFix.length, lignesLisibles(toFix).join("\n")]);
    return toFix.some(estRadio) ? `${text}\n\n${msg("tfToFixSendRadio")}` : text;
}

// TrueGlide (contre-audit de b6528127, D9) : une erreur imprévue (mémoire du navigateur pleine…) est dite, et l'écran
// ne reste pas bloqué sur « envoi »
async function sendNow() {
    try {
        await sendSteps();
    } catch (e) {
        showResult({ ok: false, reason: "erreur", reply: String(e?.message ?? e) });
    }
}

async function sendSteps() {
    state.sending = true;
    state.sent = "";
    state.sentReread = false;
    // TrueGlide (28/12/2026, audit) : d'abord les contrôles (firmware, même carte, écritures, valeurs, ports) : un
    // refus arrive avant la sauvegarde et avant toute question (avant : le pilote confirmait, puis l'envoi refusait)
    const { checkBeforeSend } = await import("@/js/trueglide/offline/send.js");
    const pre = await checkBeforeSend();
    if (!pre.ok) {
        if (pre.reason === "redemarrage") {
            // TrueGlide (29/12/2026, D5) : la carte redémarre sans rien enregistrer ; le pilote renvoie après la
            // reconnexion (la carte est alors relue)
            const { requestCleanReboot } = await import("@/js/trueglide/clean_boot");
            const { reinitializeConnection } = await import("@/js/serial_backend");
            requestCleanReboot(() => reinitializeConnection());
        }
        showResult(pre);
        return;
    }
    // TrueGlide (28/12/2026, audit du protocole hors ligne) : sauvegarde de la vraie carte lue et contrôlée AVANT la
    // première question (comme pour les ESC) ; illisible ou vide : arrêt, aucune question, rien n'est écrit.
    const backup = await backupBeforeWrite(board.value?.carte?.drone || board.value?.carte?.nom);
    if (!backup.ok) {
        state.sending = false;
        state.sent = msg("tfOfflineBackupFailed", [backup.reason]);
        state.version++;
        return;
    }
    // TrueGlide (28/12/2026) : écritures d'onglet, champ par champ, avant → après (avant : lu sur la vraie carte)
    const { previewTabChanges } = await import("@/js/trueglide/offline/send.js");
    // aperçu impossible (lecture de la vraie carte refusée…) : la question le dit
    const preview = await previewTabChanges().catch(() => Object.assign([], { incomplete: true }));
    const tabLines = preview.incomplete ? [...preview, msg("tfOfflineSendTabPreviewFailed")] : [...preview];
    // TrueGlide (29/12/2026, lot II) : l'état des ESC du drone, rappelé dans la question ; des changements ESC
    // préparés pas encore envoyés (ou un envoi ESC incomplet) : accord à part, « Annuler » par défaut
    const { escContext } = await import("@/js/trueglide/offline/send.js");
    const esc = escContext();
    if (esc.escPending && !(await askConfirm(msg("tfOfflineEscPendingConfirm", [esc.escPending])))) {
        state.sending = false;
        state.sent = msg("tfOfflineSendCancelledBackup", [backup.file]);
        state.version++;
        return;
    }
    // TrueGlide (audit du 29/12, point 10) : changements ESC préparés d'un drone gardé avant la v45 (carte inconnue)
    if (esc.escLegacy && !(await askConfirm(msg("tfOfflineEscLegacyConfirm", [esc.escLegacy])))) {
        state.sending = false;
        state.sent = msg("tfOfflineSendCancelledBackup", [backup.file]);
        state.version++;
        return;
    }
    // réglages à corriger : le pilote revient les corriger, ou envoie le reste
    const toFix = listeACorriger(board.value);
    if (toFix.length && !(await askConfirm(toFixQuestion(toFix), toFixButtons()))) {
        state.sending = false;
        state.sent = msg("tfOfflineSendCancelledBackup", [backup.file]);
        state.version++;
        return;
    }
    if (!(await askConfirm(`${sendQuestion(tabLines)}\n\n${escSummary(esc.escDrone, msg)}`))) {
        state.sending = false;
        state.sent = msg("tfOfflineSendCancelledBackup", [backup.file]);
        state.version++;
        return;
    }
    const { sendPrepared } = await import("@/js/trueglide/offline/send.js");
    // TrueGlide (contre-audit de 0829b0a1, E3) : la carte hors ligne lue avant les questions ; chaque appel d'envoi la
    // compare (id, version)
    const options = { backup, seen: { id: pre.rec?.id ?? null, rev: pre.rec?.rev ?? 0 } };
    let r = await sendPrepared(options);
    // la vraie carte a changé depuis la récolte (ou depuis le dernier envoi) : le pilote décide
    if (!r.ok && (r.reason === "changee" || r.reason === "inconnue")) {
        const aussi = r.mesurees && !r.mesures ? [msg("tfOfflineBoardMeasuredToo", [r.mesurees])] : [];
        const question =
            r.reason === "changee"
                ? msg(r.mesures ? "tfOfflineBoardMeasured" : "tfOfflineBoardChanged", [
                      r.count,
                      [...r.lignes, ...aussi].join("\n"),
                      r.file,
                  ])
                : msg("tfOfflineBoardUnknown", [r.file]);
        if (await askConfirm(question)) {
            Object.assign(options, { force: true, backup: r.backup });
            r = await sendPrepared(options);
        } else {
            r = { ok: false, reason: "annule", file: r.file };
        }
    }
    // changements à risque : confirmation à part, ligne par ligne, avec la valeur d'avant
    if (!r.ok && r.reason === "risque") {
        if (await askConfirm(riskyQuestion(r.risky, msg))) {
            Object.assign(options, { risksOk: true, backup: r.backup });
            r = await sendPrepared(options);
        } else {
            r = { ok: false, reason: "annule", file: r.file };
        }
    }
    showResult(r);
    // TrueGlide (29/12/2026, défaut 12) : enregistré mais pas relu comme prévu : la sauvegarde de cet envoi peut être
    // remise, question à part
    await proposeRestore(r, options.backup);
}

async function proposeRestore(sendResult, backup) {
    const { offerRestore, restoreOnBoard } = await import("@/js/trueglide/offline/restore_backup.js");
    const done = await offerRestore(sendResult, backup, {
        ask: askConfirm,
        msg,
        restore: async (b) => {
            state.sending = true;
            state.version++;
            return restoreOnBoard(b);
        },
    });
    if (done.impossible) {
        state.sent += ` ${msg("tfOfflineRestoreImpossible", [done.impossible, backup?.file ?? sendResult?.file ?? "?"])}`;
        state.version++;
        return;
    }
    if (!done.accepted) {
        return;
    }
    const r = done.result;
    state.sending = false;
    if (r.ok) {
        state.sent = msg("tfOfflineRestoreDone", [backup.file]);
        state.sentOk = true;
    } else if (r.reason === "refus") {
        state.sent = msg("tfOfflineRestoreRefused", [r.line, r.reply, backup.file]);
    } else if (r.reason === "ecart") {
        state.sent = msg("tfOfflineRestoreMismatch", [r.lignes.length, r.lignes.slice(0, 10).join("\n"), backup.file]);
    } else if (r.reason === "coupure") {
        state.sent = msg("tfOfflineRestoreCut", [r.line, r.reply, backup.file]);
    } else if (r.reason === "save") {
        state.sent = msg(r.uncertain ? "tfOfflineRestoreSaveUncertain" : "tfOfflineRestoreSaveFailed", [
            r.error,
            backup.file,
        ]);
    } else if (r.reason === "nonRelue") {
        state.sent = msg("tfOfflineRestoreUnread", [backup.file]);
    } else {
        state.sent = msg("tfOfflineRestoreImpossible", [r.reply, backup.file]);
    }
    if (!r.ok && ["refus", "save", "nonRelue"].includes(r.reason)) {
        state.sent += connectHint();
    }
    state.version++;
}

// TrueGlide (01/01/2027) : « Connexion automatique » éteinte : la carte qui redémarre ne revient pas toute seule
const REBOOTS = new Set(["redemarrage", "refus", "escDesaccord", "save", "saveIncertain"]);
const connectHint = () => (DeviceHandler.devicePicker.autoConnect ? "" : ` ${msg("tfOfflineClickConnect")}`);

// résultat de l'envoi (ou de son refus) dans la boîte
function showResult(r) {
    state.sending = false;
    state.sentOk = r.ok && !r.lost && !r.mismatches?.length && !r.toFix?.length;
    if (r.ok) {
        state.sent = `${msg("tfOfflineSent", [r.count])} ${verificationMessage(r, r.file, msg)}`;
        if (r.kept) {
            // relecture pas encore faite : rien n'est « pas confirmé », les changements l'attendent
            const waiting = r.pending && !r.verified ? "tfOfflineSendKeptPending" : "tfOfflineSendKept";
            state.sent += ` ${msg(r.lost ? "tfOfflineSendKeptLost" : waiting, [r.kept, r.file])}`;
        }
        if (r.toFix?.length) {
            state.sent += ` ${msg("tfToFixAfterSend", [r.toFix.join("\n")])}`;
        }
    } else if (r.reason === "annule") {
        state.sent = msg("tfOfflineSendCancelledBackup", [r.file]);
    } else if (r.reason === "sauvegarde") {
        state.sent = msg("tfOfflineBackupFailed", [r.reply]);
    } else if (r.reason === "coupure") {
        state.sent = msg("tfOfflineSendCut", [r.file]);
    } else if (r.reason === "api") {
        state.sent = msg("tfOfflineSendApiTooNew", [r.reply]);
    } else if (r.reason === "interdit") {
        state.sent = msg("tfOfflineSendForbidden", [r.write?.cli ?? `MSP ${r.write?.code}`]);
    } else if (r.reason === "valeur") {
        state.sent = msg("tfOfflineSendBadValue", [r.write?.cli ?? `MSP ${r.write?.code}`]);
    } else if (r.reason === "save") {
        state.sent = msg("tfOfflineSendSaveFailed", [r.reply]);
    } else if (r.reason === "saveIncertain") {
        state.sent = msg("tfOfflineSendSaveUncertain", [r.reply, r.file]);
    } else if (r.reason === "enregistrementPerdu") {
        state.sent = `${msg("tfOfflineNothingSent")} ${msg("tfOfflineSaveLost")}`;
    } else if (r.reason === "listePerimee") {
        state.sent = msg("tfOfflineSendListStale");
    } else if (r.reason === "deuxCartes") {
        state.sent = msg("tfOfflineSendTwoSources");
    } else if (r.reason === "changeeAilleurs") {
        state.sent = msg("tfOfflineSendChangedElsewhere");
    } else if (r.reason === "redemarrage") {
        state.sent = msg("tfOfflineSendRebootFirst");
    } else if (r.reason === "esc") {
        state.sent = msg("tfOfflineSendEscBusy");
    } else if (r.reason === "escInconnus") {
        state.sent = msg("tfOfflineSendEscUnknown");
    } else if (r.reason === "escDesaccord") {
        state.sent = msg("tfOfflineSendEscMismatch", [r.reply]);
    } else if (r.reason === "nonRelisible") {
        const name = Object.keys(MSPCodes).find((k) => MSPCodes[k] === Number(r.write?.code)) ?? `MSP ${r.write?.code}`;
        state.sent = msg(r.profile ? "tfOfflineSendNoRereadProfile" : "tfOfflineSendNoReread", [name]);
    } else if (r.reason === "refus") {
        state.sent = msg("tfOfflineSendRefused", [r.write?.cli ?? r.write?.code, r.reply]);
        if (r.aside) {
            state.sent += ` ${msg("tfToFixAside")}`;
        }
    } else {
        state.sent = `${msg("tfOfflineSendFailed")} ${r.reply ?? r.reason}`;
    }
    if (!r.ok && REBOOTS.has(r.reason)) {
        state.sent += connectHint();
    }
    // TrueGlide (contre-audit de b6528127, D9) : carte hors ligne pas mise à jour dans ce navigateur
    if (r.storageError) {
        state.sentOk = false;
        state.sent += ` ${msg("tfOfflineSendStorageError", [r.storageError])}`;
    }
    state.version++;
}

async function remove(b) {
    const pending = pendingCount(b.rec);
    const text = pending
        ? msg("tfOfflineRemoveConfirmPending", [boardLabel(b.rec), pending])
        : msg("tfOfflineRemoveConfirm", [boardLabel(b.rec)]);
    if (!(await askConfirm(text))) {
        return;
    }
    removeBoard(b.index);
    boardChanged();
}

function download() {
    const b = board.value;
    if (!b) {
        return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(b, null, 1)], { type: "application/json" }));
    const name = (b.carte?.drone || b.carte?.nom || "carte").replace(/[^A-Za-z0-9_-]+/g, "_");
    a.download = `${name}_${b.date ? dayStamp(b.date) : ""}.trueglide-carte.json`;
    a.click();
    URL.revokeObjectURL(a.href);
}
</script>
