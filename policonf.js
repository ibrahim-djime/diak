// ===============================
// MENU MOBILE
// ===============================

const menuButton = document.getElementById("menu-button");
const sidebar = document.getElementById("sidebar");

if (menuButton && sidebar) {

    menuButton.addEventListener("click", function (e) {
        e.stopPropagation();
        sidebar.classList.toggle("open");
    });

    document.addEventListener("click", function (e) {

        if (
            sidebar.classList.contains("open") &&
            !sidebar.contains(e.target) &&
            e.target !== menuButton
        ) {
            sidebar.classList.remove("open");
        }

    });

    sidebar.querySelectorAll("a").forEach(link => {

        link.addEventListener("click", () => {

            sidebar.classList.remove("open");

        });

    });

}


// ===============================
// BARRE DE LECTURE
// ===============================

const progressBar = document.getElementById("progress-bar");

window.addEventListener("scroll", () => {

    const scrollTop = window.scrollY;

    const documentHeight =
        document.documentElement.scrollHeight - window.innerHeight;

    const percent = (scrollTop / documentHeight) * 100;

    progressBar.style.width = percent + "%";

});


// ===============================
// SECTION ACTIVE
// ===============================

const sections = document.querySelectorAll("section");
const navLinks = document.querySelectorAll(".sidebar a");

window.addEventListener("scroll", () => {

    let current = "";

    sections.forEach(section => {

        const sectionTop = section.offsetTop - 130;

        if (window.scrollY >= sectionTop) {

            current = section.getAttribute("id");

        }

    });

    navLinks.forEach(link => {

        link.classList.remove("active");

        if (link.getAttribute("href") === "#" + current) {

            link.classList.add("active");

        }

    });

});