import re
import unittest
from collections import defaultdict
from pathlib import Path

from jinja2 import Environment, FileSystemLoader


class TestGoalDisplay(unittest.TestCase):
    def test_goal_format_on_all_test_tabs(self):
        template_dir = Path(__file__).resolve().parent.parent / 'templates'
        template = Environment(loader=FileSystemLoader(template_dir), autoescape=True).get_template('test.html')
        values = [(5, '5'), (5.2, '5.20'), (5.236, '5.24'),
                  (0, '0'), (None, '0')]
        rows = [defaultdict(int, id=index, goal=value)
                for index, (value, _) in enumerate(values)]

        for page in ('STHI', 'HDMx', 'OLB', 'PHVI', 'BI', 'V8'):
            with self.subTest(page=page):
                html = template.render(
                    current_page=page, rows=rows,
                    url_for=lambda *args, **kwargs: '#',
                )
                tbody = re.search(r'<tbody>(.*?)</tbody>', html, re.DOTALL).group(1)
                inputs = re.findall(r'<input type="number" step="([^"]+)" class="table-input goal-input"\s+'
                                    r'value="([^"]*)"\s+data-original="([^"]*)"', tbody)
                self.assertEqual(inputs, [('0.01', expected, expected) for _, expected in values])


if __name__ == '__main__':
    unittest.main()
