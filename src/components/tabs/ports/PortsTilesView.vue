<template>
    <UiBox type="warning" highlight class="mb-4">
        <p>{{ $t("portsTilesHelp") }}</p>
    </UiBox>

    <TabLoadingState v-if="isLoading" size="size-8" color-class="text-muted">
        <span class="ml-2 text-dimmed">{{ $t("dataWaitingForData") }}</span>
    </TabLoadingState>

    <template v-else-if="!supported">
        <UiBox type="neutral" highlight>
            <p>{{ $t("portsPeripheralsUnsupported") }}</p>
        </UiBox>
    </template>

    <template v-else>
        <div class="flex items-center gap-2 mt-4 mb-2">
            <div class="text-sm font-semibold flex-1">{{ $t("portsSectionSerial") }}</div>
            <UButton
                size="xs"
                :variant="viewMode === 'table' ? 'solid' : 'outline'"
                icon="i-lucide-table"
                :label="$t('trueglidePortsViewTable')"
                @click="setViewMode('table')"
            />
            <UButton
                size="xs"
                :variant="viewMode === 'tiles' ? 'solid' : 'outline'"
                icon="i-lucide-layout-grid"
                :label="$t('trueglidePortsViewTiles')"
                @click="setViewMode('tiles')"
            />
        </div>
        <div v-if="viewMode === 'table'" class="overflow-x-auto">
            <table class="text-xs border-collapse">
                <thead>
                    <tr>
                        <th class="text-left p-2 border-b border-default">{{ $t("trueglidePortsColumnPort") }}</th>
                        <th
                            v-for="col in portsTable.columns"
                            :key="col.key"
                            class="text-center p-2 border-b border-default"
                        >
                            <UButton
                                v-if="col.tab"
                                variant="link"
                                size="xs"
                                :label="col.label"
                                :title="$t('portsTileConfigure')"
                                @click="switchTab(col.tab)"
                            />
                            <span v-else>{{ col.label }}</span>
                        </th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="row in portsTable.rows" :key="row.identifier" class="border-b border-default">
                        <td class="p-2 font-semibold whitespace-nowrap">
                            {{ row.displayName }}
                            <div v-if="row.inactiveReason" class="font-normal text-warning">
                                {{ describeInactiveReason(row.inactiveReason).label }}
                            </div>
                        </td>
                        <td v-for="col in portsTable.columns" :key="col.key" class="p-2 text-center">
                            <span
                                v-if="row.cells[col.key]"
                                class="inline-flex items-center gap-1"
                                :title="
                                    $t(row.cells[col.key]!.active ? 'portsClaimActiveHelp' : 'portsClaimInactiveHelp')
                                "
                            >
                                <UIcon
                                    :name="
                                        row.cells[col.key]!.active ? 'i-lucide-circle-check' : 'i-lucide-alert-triangle'
                                    "
                                    :class="row.cells[col.key]!.active ? 'text-success' : 'text-warning'"
                                    class="size-4"
                                />
                                <span v-if="row.cells[col.key]!.instances.some((i) => i)">{{
                                    row.cells[col.key]!.instances.filter((i) => i).join(", ")
                                }}</span>
                            </span>
                            <span v-else class="text-dimmed">–</span>
                        </td>
                    </tr>
                </tbody>
            </table>
        </div>
        <div v-else class="grid grid-cols-[repeat(auto-fill,minmax(15rem,22rem))] gap-3">
            <UiBox
                v-for="port in serialTiles"
                :key="port.identifier"
                :type="port.inactive ? 'warning' : 'neutral'"
                :title="port.displayName"
            >
                <div v-if="port.inactive" class="flex items-center gap-2 text-xs text-warning">
                    <UIcon name="i-lucide-alert-triangle" class="size-4 shrink-0" />
                    <span class="flex-1">{{ port.inactive.label }}</span>
                    <UButton
                        v-if="port.inactive.tab"
                        variant="link"
                        size="xs"
                        :label="$t('portsTileConfigure')"
                        @click="switchTab(port.inactive.tab)"
                    />
                </div>
                <div v-if="!port.claims.length" class="text-xs text-dimmed">
                    {{ $t("portsTileUnassigned") }}
                </div>
                <div v-for="claim in port.claims" :key="claim.name" class="flex items-center gap-2 text-xs">
                    <UIcon
                        :name="claim.active ? 'i-lucide-circle-check' : 'i-lucide-alert-triangle'"
                        :class="claim.active ? 'text-success' : 'text-warning'"
                        :title="$t(claim.active ? 'portsClaimActiveHelp' : 'portsClaimInactiveHelp')"
                        class="size-4 shrink-0"
                    />
                    <span class="flex-1">{{ claim.label }}</span>
                    <UButton
                        v-if="claim.tab"
                        variant="link"
                        size="xs"
                        :label="$t('portsTileConfigure')"
                        @click="switchTab(claim.tab)"
                    />
                </div>
            </UiBox>
        </div>

        <template v-if="canNodes.length">
            <div class="text-sm font-semibold mt-4 mb-2">{{ $t("portsSectionDronecan") }}</div>
            <div class="grid grid-cols-[repeat(auto-fill,minmax(15rem,22rem))] gap-3">
                <UiBox
                    v-for="node in canNodeTiles"
                    :key="node.nodeId"
                    :type="healthBoxType(node.health)"
                    :title="`${$t('portsTileCanNode')} ${node.nodeId}`"
                >
                    <div class="text-xs">{{ node.name }}</div>
                    <div class="flex items-center gap-2 text-xs">
                        <UIcon
                            :name="node.health === 'OK' ? 'i-lucide-circle-check' : 'i-lucide-alert-triangle'"
                            :class="node.health === 'OK' ? 'text-success' : 'text-warning'"
                            class="size-4 shrink-0"
                        />
                        <span
                            >{{ node.health }}<template v-if="node.mode">, {{ node.mode }}</template></span
                        >
                    </div>
                    <div v-for="sensor in node.sensorLinks" :key="sensor.name" class="flex items-center gap-2 text-xs">
                        <span class="flex-1 text-dimmed">{{ sensor.name }}</span>
                        <UButton
                            v-if="sensor.tab"
                            variant="link"
                            size="xs"
                            :label="$t('portsTileConfigure')"
                            @click="switchTab(sensor.tab)"
                        />
                    </div>
                </UiBox>
            </div>
        </template>

        <template v-if="sensors.length">
            <div class="text-sm font-semibold mt-4 mb-2">{{ $t("portsSectionSensors") }}</div>
            <div class="grid grid-cols-[repeat(auto-fill,minmax(15rem,22rem))] gap-3">
                <UiBox v-for="sensor in sensorTiles" :key="sensor.key" type="neutral" :title="sensor.label">
                    <div class="flex items-center gap-2 text-xs">
                        <UIcon
                            :name="sensor.detected ? 'i-lucide-circle-check' : 'i-lucide-alert-triangle'"
                            :class="sensor.detected ? 'text-success' : 'text-warning'"
                            class="size-4 shrink-0"
                        />
                        <span class="flex-1">
                            {{ sensor.hardware }}<template v-if="sensor.bus"> — {{ sensor.bus }}</template>
                        </span>
                    </div>
                    <div v-if="!sensor.detected" class="text-xs text-warning">
                        {{ $t("portsSensorNotDetected") }}
                    </div>
                </UiBox>
            </div>
        </template>
    </template>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useTranslation } from "i18next-vue";
import { switchTab } from "../../../js/tab_switch";
import UiBox from "@/components/elements/UiBox.vue";
import TabLoadingState from "@/components/elements/TabLoadingState.vue";
import { usePeripherals } from "../../../composables/ports/usePeripherals";
import { describeClaim, describeInactiveReason } from "../../../composables/ports/portClaims";
import { buildPortsTable } from "../../../composables/ports/portsTable";

const { t } = useTranslation();

const { isLoading, supported, serialPorts, canNodes, sensors, load } = usePeripherals();

// Which tab configures each DroneCAN sensor, so a node tile can link to it the same way a serial
// port tile links to the tab that claims it. This tab stays read-only: the link only navigates.
const DRONECAN_SENSOR_TABS: Record<string, string | undefined> = {
    GPS: "gps",
    MAG: "sensors",
    AIRSPEED: "sensors",
    ESC: "motors",
};

const canNodeTiles = computed(() =>
    canNodes.value.map((node) => ({
        ...node,
        sensorLinks: node.sensors.map((sensor) => {
            const name = sensor.toUpperCase();
            return { name, tab: DRONECAN_SENSOR_TABS[name] ?? null };
        }),
    })),
);

const serialTiles = computed(() =>
    serialPorts.value.map((port) => ({
        ...port,
        inactive: port.inactiveReason ? describeInactiveReason(port.inactiveReason) : null,
        claims: port.claims.map((claim) => ({ ...claim, ...describeClaim(claim.name) })),
    })),
);

// TrueGlide (choix de Johann, 05/12): the table every time the tab opens, the tiles only after a click on
// « Tuiles ». Nothing is remembered: the next opening shows the table again.
const viewMode = ref<"table" | "tiles">("table");
function setViewMode(mode: "table" | "tiles") {
    viewMode.value = mode;
}
const portsTable = computed(() => buildPortsTable(serialPorts.value));

const sensorClassLabels: Record<string, string | undefined> = {
    gyro: "portsSensorGyro",
    acc: "portsSensorAcc",
    baro: "portsSensorBaro",
    mag: "portsSensorMag",
};

const sensorTiles = computed(() =>
    sensors.value.map((sensor) => {
        const [sensorClass, instance] = sensor.key.split(" ");
        const base = t(sensorClassLabels[sensorClass] ?? sensorClass);
        return { ...sensor, label: instance ? `${base} ${instance}` : base };
    }),
);

function healthBoxType(health: string) {
    if (health === "OK") {
        return "neutral";
    }
    return health === "WARNING" ? "warning" : "error";
}

onMounted(async () => {
    await load();
});
</script>
