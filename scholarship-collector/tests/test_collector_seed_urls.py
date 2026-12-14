import unittest
from io import BytesIO
import types
import zipfile
from unittest.mock import patch

from bs4 import BeautifulSoup
from app.collectors.generic import GenericCollector, should_accept
from app.services.fetcher import Fetcher, FetchResult
import requests


class RecordingFetcher:
    def __init__(self):
        self.urls = []
        self._robots_cache = {}

    def fetch(self, url, render_js=False):
        self.urls.append(url)
        return FetchResult(
            url=url,
            html="<html><head><title>Page de test</title></head><body></body></html>",
            final_url=url,
            status_code=200,
        )


class PageFetcher:
    def __init__(self, pages):
        self.pages = pages
        self._robots_cache = {}

    def fetch(self, url, render_js=False):
        return FetchResult(
            url=url,
            html=self.pages[url],
            final_url=url,
            status_code=200,
            content_type="text/html",
        )


class CollectorSeedUrlTests(unittest.TestCase):
    def test_collects_every_configured_seed_url(self):
        fetcher = RecordingFetcher()
        source = {
            "id": "test",
            "name": "Source de test",
            "url": "https://example.org/",
            "seed_urls": [
                "https://example.org/",
                "https://announcements.example.net/",
            ],
        }

        collector = GenericCollector(source, fetcher)
        collector.collect()

        self.assertEqual(fetcher.urls, source["seed_urls"])
        self.assertEqual(collector.report["root_status"], 200)
        self.assertEqual(
            [result["url"] for result in collector.report["root_results"]],
            source["seed_urls"],
        )

    def test_single_url_sources_keep_their_existing_entry_point(self):
        fetcher = RecordingFetcher()
        source = {
            "id": "test",
            "name": "Source de test",
            "url": "https://example.org/",
        }

        GenericCollector(source, fetcher).collect()

        self.assertEqual(fetcher.urls, [source["url"]])

    def test_generic_opportunity_listing_title_is_not_an_offer(self):
        title = "Current scholarship opportunities and public updates"

        self.assertTrue(
            GenericCollector._is_hub_page("https://example.org/", title)
        )
        self.assertFalse(
            should_accept(
                10,
                False,
                title,
                "",
                "Applications are open. Apply now. Deadline: 30 June 2027.",
            )
        )

    def test_discovers_news_and_official_pdf_links(self):
        collector = GenericCollector(
            {
                "id": "test",
                "name": "Source",
                "url": "https://example.org",
                "allowed_domains": ["documents.example.net"],
            },
            RecordingFetcher(),
        )
        soup = BeautifulSoup(
            """
            <a href="/news/china-scholarship-call">Scholarship call</a>
            <a href="https://documents.example.net/call.pdf">Official notice</a>
            <a href="/faq">FAQ</a>
            """,
            "html.parser",
        )

        links = collector._get_links(soup, "https://example.org/")

        self.assertIn(
            ("Scholarship call", "https://example.org/news/china-scholarship-call", True),
            links,
        )
        self.assertIn(
            ("Official notice", "https://documents.example.net/call.pdf", True),
            links,
        )
        self.assertFalse(any("/faq" in url for _, url, _ in links))

    def test_extracts_the_direct_external_application_url(self):
        collector = GenericCollector(
            {"id": "test", "name": "Source", "url": "https://example.org"},
            RecordingFetcher(),
        )
        soup = BeautifulSoup(
            '<a href="https://apply.example.net/form">Apply now</a>',
            "html.parser",
        )

        self.assertEqual(
            collector._extract_application_url(soup, "https://example.org/call"),
            "https://apply.example.net/form",
        )

    def test_offer_page_url_is_not_used_as_fake_application_url(self):
        collector = GenericCollector(
            {"id": "test", "name": "Source", "url": "https://example.org"},
            RecordingFetcher(),
        )
        text = (
            "Applications are open for the fully funded master's scholarship. "
            "Apply now. Deadline: 30 June 2027."
        )
        scholarship = collector._build_scholarship(
            title="Global Master's Scholarship",
            url="https://example.org/call",
            source_url="https://example.org",
            text=text,
            soup=BeautifulSoup("<main></main>", "html.parser"),
            label="",
            main_text=text,
            application_url=None,
        )

        self.assertIsNone(scholarship.application_url)

    def test_social_share_link_is_not_used_as_application_url(self):
        collector = GenericCollector(
            {"id": "test", "name": "Source", "url": "https://example.org"},
            RecordingFetcher(),
        )
        soup = BeautifulSoup(
            """
            <a href="https://www.facebook.com/sharer/sharer.php?u=https://example.org/application">
              Share
            </a>
            <a href="https://apply.example.net/form">Apply now</a>
            """,
            "html.parser",
        )

        self.assertEqual(
            collector._extract_application_url(
                soup, "https://example.org/call"
            ),
            "https://apply.example.net/form",
        )

    def test_reads_text_and_links_from_pdf(self):
        page = type("PdfPage", (), {
            "extract_text": lambda self: "A government scholarship call.",
            "get": lambda self, key, default=None: [],
        })()
        reader = type("PdfReader", (), {"pages": [page]})()

        with patch("pypdf.PdfReader", return_value=reader):
            text, links, ocr_attempted = GenericCollector._read_pdf(b"%PDF")

        self.assertEqual(text, "A government scholarship call.")
        self.assertEqual(links, [])
        self.assertFalse(ocr_attempted)

    def test_mixed_pdf_ocr_preserves_native_text_pages(self):
        class PdfPage:
            def __init__(self, text):
                self.text = text

            def extract_text(self):
                return self.text

            def get(self, key, default=None):
                return []

        class RenderedPage:
            def get_pixmap(self, matrix, alpha):
                return types.SimpleNamespace(
                    width=1, height=1, samples=b"\x00\x00\x00"
                )

        class PdfDocument:
            def __init__(self):
                self.pages = [RenderedPage(), RenderedPage()]

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def __len__(self):
                return len(self.pages)

            def __getitem__(self, index):
                return self.pages[index]

        pymupdf = types.ModuleType("pymupdf")
        pymupdf.Matrix = lambda *args: None
        pymupdf.open = lambda **kwargs: PdfDocument()
        pytesseract = types.ModuleType("pytesseract")
        pytesseract.pytesseract = types.SimpleNamespace(tesseract_cmd=None)
        pytesseract.get_tesseract_version = lambda: "test"
        pytesseract.image_to_string = lambda image, lang: "OCR page text"
        pil = types.ModuleType("PIL")
        pil.Image = types.SimpleNamespace(
            frombytes=lambda *args: object()
        )
        reader = types.SimpleNamespace(pages=[
            PdfPage("Native page text is long enough to avoid OCR."),
            PdfPage(""),
        ])

        with patch("pypdf.PdfReader", return_value=reader), \
                patch("app.collectors.generic.shutil.which", return_value="tesseract"), \
                patch.dict("sys.modules", {
                    "pymupdf": pymupdf,
                    "pytesseract": pytesseract,
                    "PIL": pil,
                }):
            text, links, ocr_attempted = GenericCollector._read_pdf(b"%PDF")

        self.assertIn("Native page text is long enough", text)
        self.assertIn("OCR page text", text)
        self.assertEqual(links, [])
        self.assertTrue(ocr_attempted)

    def test_records_year_mismatch_between_announcement_and_pdf(self):
        source_url = (
            "https://example.org/bourse-china-2027-2028/"
        )
        pdf_url = (
            "https://example.org/files/bourse-china-2026-2027.pdf"
        )
        collector = GenericCollector(
            {"id": "test", "name": "Source", "url": source_url},
            RecordingFetcher(),
        )
        pdf_result = FetchResult(
            url=pdf_url,
            html="",
            final_url=pdf_url,
            status_code=200,
            content=b"%PDF",
            content_type="application/pdf",
        )
        with patch.object(
            GenericCollector,
            "_read_pdf",
            return_value=(
                "Master scholarship application call deadline 30 December 2026.",
                [],
                False,
            ),
        ):
            collector._examine_pdf(
                pdf_url, source_url, "China Scholarship", 1, source_url,
                result=pdf_result,
            )

        self.assertEqual(len(collector.report["document_conflicts"]), 1)
        self.assertIn("2027-2028", collector.report["document_conflicts"][0]["message"])
        self.assertIn("2026-2027", collector.report["document_conflicts"][0]["message"])

    def test_browser_fallback_is_used_for_an_http_timeout(self):
        fetcher = Fetcher()
        browser_result = FetchResult(
            url="https://example.org/call",
            html="<html><body>Rendered call</body></html>",
            final_url="https://example.org/call",
            status_code=200,
            browser_used=True,
        )
        with patch("app.services.fetcher.settings.ENABLE_BROWSER", True), \
                patch.object(fetcher, "check_robots", return_value={"allowed": True}), \
                patch.object(fetcher, "fetch_requests", side_effect=requests.Timeout()), \
                patch.object(fetcher, "fetch_browser", return_value=browser_result) as browser:
            result = fetcher.fetch("https://example.org/call", render_js=True)

        self.assertIs(result, browser_result)
        browser.assert_called_once_with("https://example.org/call")

    def test_browser_is_not_used_to_bypass_an_http_block(self):
        fetcher = Fetcher()
        blocked_result = FetchResult(
            url="https://example.org/call",
            html="",
            final_url="https://example.org/call",
            status_code=403,
            status_class="source_bloquee",
        )
        with patch("app.services.fetcher.settings.ENABLE_BROWSER", True), \
                patch.object(fetcher, "check_robots", return_value={"allowed": True}), \
                patch.object(fetcher, "fetch_requests", return_value=blocked_result), \
                patch.object(fetcher, "fetch_browser") as browser:
            result = fetcher.fetch("https://example.org/call", render_js=True)

        self.assertIs(result, blocked_result)
        browser.assert_not_called()

    def test_failed_browser_render_keeps_initial_html_and_reports_error(self):
        fetcher = Fetcher()
        initial_result = FetchResult(
            url="https://example.org/call",
            html='<html><body><div id="app"></div><script src="/app.js"></script></body></html>',
            final_url="https://example.org/call",
            status_code=200,
        )
        with patch("app.services.fetcher.settings.ENABLE_BROWSER", True), \
                patch.object(fetcher, "check_robots", return_value={"allowed": True}), \
                patch.object(fetcher, "fetch_requests", return_value=initial_result), \
                patch.object(
                    fetcher, "fetch_browser",
                    side_effect=RuntimeError("navigation timeout"),
                ):
            result = fetcher.fetch("https://example.org/call", render_js=True)

        self.assertIs(result, initial_result)
        self.assertIn("navigation timeout", result.browser_error)

    def test_world_bank_country_list_enriches_only_jjwbgsp(self):
        offer_url = "https://www.worldbank.org/en/programs/scholarships/jj-wbgsp"
        country_url = (
            "https://www.worldbank.org/en/brief/countries-eligible-for-jjwbgsp"
        )
        fetcher = PageFetcher({
            offer_url: (
                "<html><head><title>JJ/WBGSP Scholarship</title></head>"
                "<body><main><h1>JJ/WBGSP Scholarship</h1>"
                "<p>Applications are open for the fully funded master's "
                "scholarship. Apply now.</p></main></body></html>"
            ),
            country_url: (
                "<html><head><title>Countries Eligible for the JJWBGSP "
                "Scholarship</title></head><body><main>"
                "<p>Eligible countries for the 2027 JJ/WBGSP: Mali, Ghana.</p>"
                "</main></body></html>"
            ),
        })
        source = {
            "id": "world-bank",
            "name": "Banque Mondiale",
            "url": offer_url,
            "seed_urls": [offer_url, country_url],
            "country": "International",
        }

        offers = GenericCollector(source, fetcher).collect()

        self.assertEqual(len(offers), 1)
        self.assertIs(offers[0].mali_eligible, True)
        self.assertIn("Mali", offers[0].eligible_countries)

    def test_rejected_information_page_still_returns_discovery_links(self):
        source_url = "https://example.org/eligibility"
        fetcher = PageFetcher({
            source_url: (
                "<html><head><title>Eligibility criteria</title></head>"
                "<body><main><p>Information for applicants.</p>"
                '<a href="/news/china-scholarship-call">'
                "China scholarship call</a></main></body></html>"
            ),
        })
        collector = GenericCollector(
            {"id": "test", "name": "Source", "url": source_url}, fetcher
        )

        scholarship, links = collector._examine(
            source_url, source_url, "", 0
        )

        self.assertIsNone(scholarship)
        self.assertIn(
            (
                "China scholarship call",
                "https://example.org/news/china-scholarship-call",
                True,
            ),
            links,
        )

    def test_untrusted_external_apply_link_is_reported_not_crawled(self):
        collector = GenericCollector(
            {"id": "test", "name": "Source", "url": "https://example.org"},
            RecordingFetcher(),
        )
        soup = BeautifulSoup(
            '<a href="https://apply.example.net/form">Apply online</a>',
            "html.parser",
        )

        links = collector._get_links(soup, "https://example.org/")

        self.assertEqual(links, [])
        self.assertEqual(
            collector.report["external_application_candidates"][0]["url"],
            "https://apply.example.net/form",
        )

    def test_allowlisted_external_link_is_crawlable(self):
        collector = GenericCollector(
            {
                "id": "test",
                "name": "Source",
                "url": "https://example.org",
                "allowed_domains": ["apply.example.net"],
            },
            RecordingFetcher(),
        )
        soup = BeautifulSoup(
            '<a href="https://apply.example.net/call.pdf">Official notice</a>',
            "html.parser",
        )

        links = collector._get_links(soup, "https://example.org/")

        self.assertEqual(
            links,
            [(
                "Official notice",
                "https://apply.example.net/call.pdf",
                True,
            )],
        )
        self.assertEqual(
            collector.report["trusted_external_links_discovered"], 1
        )

    def test_safe_url_rejects_private_or_credentialed_destinations(self):
        self.assertFalse(GenericCollector._safe_http_url("file:///etc/passwd"))
        self.assertFalse(GenericCollector._safe_http_url("http://127.0.0.1/"))
        self.assertFalse(GenericCollector._safe_http_url("http://127.1/"))
        self.assertFalse(GenericCollector._safe_http_url("http://user:pass@example.org"))
        self.assertFalse(GenericCollector._safe_http_url("http://localhost/"))
        self.assertTrue(GenericCollector._safe_http_url("https://example.org/"))

    def test_jsonld_publisher_and_publication_date_are_parsed(self):
        collector = GenericCollector(
            {"id": "test", "name": "Source", "url": "https://example.org"},
            RecordingFetcher(),
        )
        soup = BeautifulSoup(
            """
            <script type="application/ld+json">
              {"@graph": [
                {"@type": "NewsArticle", "datePublished": "2027-01-03",
                 "publisher": {"@type": "Organization", "name": "Official Fund"}}
              ]}
            </script>
            """,
            "html.parser",
        )

        self.assertEqual(collector._extract_organization(soup, "fallback"), "Official Fund")
        self.assertEqual(collector._extract_published_at(soup), "2027-01-03")

    def test_docx_text_and_external_links_are_extracted_without_extraction(self):
        content = BytesIO()
        with zipfile.ZipFile(content, "w") as archive:
            archive.writestr(
                "word/document.xml",
                '<w:document xmlns:w="urn:word">'
                "<w:body><w:p><w:r><w:t>Scholarship call</w:t></w:r></w:p>"
                "</w:body></w:document>",
            )
            archive.writestr(
                "word/_rels/document.xml.rels",
                '<Relationships xmlns="urn:relationships">'
                '<Relationship Target="https://apply.example.org/form" '
                'TargetMode="External"/>'
                "</Relationships>",
            )

        text, links = GenericCollector._read_document(
            content.getvalue(), ".docx"
        )

        self.assertIn("Scholarship call", text)
        self.assertEqual(links, ["https://apply.example.org/form"])


if __name__ == "__main__":
    unittest.main()
