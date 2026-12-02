import re
import unittest
from collections import defaultdict
from pathlib import Path

from jinja2 import Environment, FileSystemLoader


class TestMorDisplay(unittest.TestCase):
    def test_mor_format_on_all_test_tabs(self):
        template_dir = Path(__file__).resolve().parent.parent / 'templates'
        environment = Environment(loader=FileSystemLoader(template_dir), autoescape=True)
        template = environment.get_template('test.html')
        values = [(5, '5.00'), (5.2, '5.20'), (5.236, '5.24'),
                  (0.001, '0.00'), (0, ''), (None, '')]
        rows = [defaultdict(int, id=index, mor=value)
                for index, (value, _) in enumerate(values)]

        for page in ('STHI', 'HDMx', 'OLB', 'PHVI', 'BI', 'V8'):
            with self.subTest(page=page):
                html = template.render(
                    current_page=page, rows=rows,
                    url_for=lambda *args, **kwargs: '#',
                )
                tbody = re.search(r'<tbody>(.*?)</tbody>', html, re.DOTALL).group(1)
                cells = re.findall(r'<td data-col="mor">(.*?)</td>', tbody, re.DOTALL)
                self.assertEqual([cell.strip() for cell in cells],
                                 [expected for _, expected in values])


if __name__ == '__main__':
    unittest.main()
