/**
 * Browser entry of the map page: the concept map and its list, or, with ?concept=<id>, one concept.
 */
import { initConcept } from "./concept-view.ts";
import { must } from "./dom.ts";
import { initMap } from "./map-view.ts";

const concept = new URLSearchParams(location.search).get("concept");
if (concept !== null && concept !== "") {
  for (const id of ["#map-heading", "#map-switch", "#map-legend", "#map-region", "#map-list"]) must<HTMLElement>(id).hidden = true;
  void initConcept(concept);
} else {
  must<HTMLElement>("#map-home").setAttribute("aria-current", "page");
  initMap();
}
