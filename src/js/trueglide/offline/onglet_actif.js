// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : nom de l'onglet ouvert, pour dire d'où vient un réglage de la liste « À corriger ».

import { i18n } from "../../localization";
import { sidebarItems } from "../../../components/sidebar/sidebar_items";
import { useNavigationStore } from "../../../stores/navigation";

export function ongletActif() {
    const tab = useNavigationStore().activeTab;
    const item = sidebarItems.find((x) => (x.tab ?? x.key) === tab);
    return (item && i18n.getMessage(item.i18n)) || tab || "";
}
