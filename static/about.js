var lang = new URLSearchParams(location.search).get("lang") || localStorage.getItem("hsr_last_lang") || "en";
if (lang === "id") {
  document.querySelector(".about-page").hidden = true;
  document.getElementById("about-id").hidden = false;
  document.documentElement.lang = "id";
  document.title = "Tentang - Trailblazer Dossier";
}
