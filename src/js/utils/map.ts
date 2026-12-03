/*
 * This file is part of Betaflight.
 *
 * Betaflight is free software. You can redistribute this software
 * and/or modify this software under the terms of the GNU General
 * Public License as published by the Free Software Foundation,
 * either version 3 of the License, or (at your option) any later
 * version.
 *
 * Betaflight is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 *
 * See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public
 * License along with this software.
 *
 * If not, see <http://www.gnu.org/licenses/>.
 */

import { View, Map, Feature } from "ol";
import { fromLonLat } from "ol/proj";
import { Tile, Vector as LayerVector } from "ol/layer";
import { OSM, XYZ, Vector as SourceVector } from "ol/source";
import { Icon, Style } from "ol/style";
import { Point } from "ol/geom";
import type Layer from "ol/layer/Layer";
import { i18n } from "../localization";

// TrueGlide (audit du 06/11/2026, mineur) : les fonds Google (satellite, hybride) ne sont chargés qu'après accord
// (une fois, gardé dans ce navigateur). Sans accord : plan OpenStreetMap, aucune requête vers Google.
const GOOGLE_CONSENT_KEY = "trueglideGoogleTilesConsent";
const GOOGLE_URLS = {
    satellite: "https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}",
    hybrid: "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}",
} as const;

function isGoogleLayer(layerKey: string): layerKey is keyof typeof GOOGLE_URLS {
    return layerKey in GOOGLE_URLS;
}

export function googleTilesAllowed(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): boolean {
    try {
        return storage?.getItem(GOOGLE_CONSENT_KEY) === "yes";
    } catch {
        return false;
    }
}

function rememberGoogleConsent(storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
    try {
        storage?.setItem(GOOGLE_CONSENT_KEY, "yes");
    } catch {
        // navigation privée : l'accord vaut pour cette page seulement
    }
}

/** The part of a map instance chooseLayer() needs. */
export interface GoogleLayerSwitch {
    googleEnabled?: boolean;
    enableGoogle?: () => void;
}

// Fond à afficher : un fond Google demande l'accord (confirm) ; refusé -> « street ». Active les URL Google si accepté.
export function chooseLayer<K extends string>(
    layerKey: K,
    instance?: GoogleLayerSwitch | null,
    ask: (message: string) => boolean | undefined = (m) => globalThis.confirm?.(m),
): K | "street" {
    if (!isGoogleLayer(layerKey)) {
        return layerKey;
    }
    let ok = googleTilesAllowed() || !!instance?.googleEnabled;
    if (!ok && ask(i18n.getMessage("tfGoogleTilesConfirm"))) {
        rememberGoogleConsent();
        ok = true;
    }
    if (!ok) {
        return "street";
    }
    instance?.enableGoogle?.();
    return layerKey;
}

export function defaultMapLayer<K extends string>(wanted: K = "satellite" as K): K | "street" {
    return isGoogleLayer(wanted) && !googleTilesAllowed() ? "street" : wanted;
}

const DEFAULT_ZOOM = 17;
const DEFAULT_LON = 0;
const DEFAULT_LAT = 0;
const ICON_IMAGE_GPS = "/images/icons/cf_icon_position.png";
const ICON_IMAGE_MAG = "/images/icons/cf_icon_position_mag.png";
const ICON_IMAGE_NOFIX = "/images/icons/cf_icon_position_nofix.png";

/** The base layers initMap() creates; exactly one is visible at a time. */
export type MapLayer = "street" | "satellite" | "hybrid";

export interface MapOptions {
    /** The element, or its id, to render into. */
    target?: string | HTMLElement;
    defaultZoom?: number;
    defaultLon?: number;
    defaultLat?: number;
    defaultLayer?: MapLayer;
}

/**
 * Create and configure an OpenLayers map instance for the GPS tab.
 * UI bindings (layer selection, fullscreen, zoom buttons) are handled by the Vue component.
 */
export function initMap(options: MapOptions = {}) {
    const {
        target = "map",
        defaultZoom = DEFAULT_ZOOM,
        defaultLon = DEFAULT_LON,
        defaultLat = DEFAULT_LAT,
        defaultLayer: wantedLayer = "satellite",
    } = options;
    const googleOk = googleTilesAllowed();
    const defaultLayer: MapLayer = googleOk ? wantedLayer : defaultMapLayer(wantedLayer);

    const lonLat = fromLonLat([defaultLon, defaultLat]);

    const mapView = new View({
        center: lonLat,
        zoom: defaultZoom,
    });

    const devicePixelRatio = window.devicePixelRatio || 1;

    const googleSources = {
        satellite: new XYZ({
            url: googleOk ? GOOGLE_URLS.satellite : undefined,
            tilePixelRatio: devicePixelRatio,
        }),
        hybrid: new XYZ({
            url: googleOk ? GOOGLE_URLS.hybrid : undefined,
            tilePixelRatio: devicePixelRatio,
        }),
    };

    const layers: Record<MapLayer, Tile> = {
        street: new Tile({
            // OSM serves 256px tiles only, so unlike XYZ it takes no tilePixelRatio.
            source: new OSM(),
            visible: defaultLayer === "street",
        }),
        satellite: new Tile({
            source: googleSources.satellite,
            visible: defaultLayer === "satellite",
        }),
        hybrid: new Tile({
            source: googleSources.hybrid,
            visible: defaultLayer === "hybrid",
        }),
    };

    const map = new Map({
        target,
        layers: [layers.street, layers.satellite, layers.hybrid],
        view: mapView,
        controls: [],
    });

    const iconGPS = new Icon({
        anchor: [0.5, 1],
        opacity: 1,
        scale: 0.5,
        src: ICON_IMAGE_GPS,
    });

    const iconMag = new Icon({
        anchor: [0.5, 1],
        opacity: 1,
        scale: 0.5,
        src: ICON_IMAGE_MAG,
    });

    const iconNoFix = new Icon({
        anchor: [0.5, 1],
        opacity: 1,
        scale: 0.5,
        src: ICON_IMAGE_NOFIX,
    });

    const iconStyleGPS = new Style({
        image: iconGPS,
    });

    const iconStyleMag = new Style({
        image: iconMag,
    });

    const iconStyleNoFix = new Style({
        image: iconNoFix,
    });

    const iconGeometry = new Point(lonLat);

    const iconFeature = new Feature({
        geometry: iconGeometry,
    });

    iconFeature.setStyle(iconStyleGPS);

    const vectorSource = new SourceVector({
        features: [iconFeature],
    });

    const currentPositionLayer = new LayerVector({
        source: vectorSource,
    });

    map.addLayer(currentPositionLayer);

    const destroy = () => {
        // Clear vector source features
        vectorSource.clear();

        // Get all layers and dispose of them
        const allLayers = map.getLayers().getArray().slice(); // Clone array to avoid mutation during iteration
        allLayers.forEach((layer) => {
            map.removeLayer(layer);
            // Dispose of layer's source if it exists. Callers only add tile and vector layers,
            // never a group, so every layer here has a source.
            const source = (layer as Layer).getSource();
            if (source && typeof source.dispose === "function") {
                source.dispose();
            }
        });

        // Dispose of the map (handles view, interactions, event listeners, controls, etc.)
        map.dispose();
    };

    const instance = {
        map,
        mapView,
        layers,
        googleEnabled: googleOk,
        enableGoogle(): void {
            if (!instance.googleEnabled) {
                googleSources.satellite.setUrl(GOOGLE_URLS.satellite);
                googleSources.hybrid.setUrl(GOOGLE_URLS.hybrid);
                instance.googleEnabled = true;
            }
        },
        iconStyleMag,
        iconStyleGPS,
        iconStyleNoFix,
        iconFeature,
        iconGeometry,
        destroy,
    };
    return instance;
}
