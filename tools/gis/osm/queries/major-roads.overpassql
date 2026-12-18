[out:json][timeout:300];
(
  way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link)$"](30.05,-97.86,30.555,-97.595);
  node["highway"="motorway_junction"](30.05,-97.86,30.555,-97.595);
  node["place"~"^(city|town|village)$"](30.05,-97.86,30.555,-97.595);
);
out body;
>;
out skel qt;
