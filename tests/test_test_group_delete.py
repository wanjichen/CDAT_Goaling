import unittest
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import scoped_session, sessionmaker

import app as application


class TestDeleteTestGroup(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine('sqlite:///:memory:').execution_options(
            schema_translate_map={application.db_schema: None}
        )
        application.TestReport.__table__.create(self.engine)
        self.session = scoped_session(sessionmaker(bind=self.engine))
        self.patches = [
            patch.object(application.db, 'session', self.session),
            patch.object(application, 'get_current_shift_from_calendar', return_value='current'),
            patch.object(application, 'get_current_user', return_value='tester'),
            patch.object(application, 'sync_phvi_goal'),
            patch.object(application, 'sync_olb_goal'),
            patch.object(application, 'sync_mark_goal'),
        ]
        self.mocks = [p.start() for p in self.patches]
        self.addCleanup(self.cleanup_resources)
        self.client = application.app.test_client()

    def cleanup_resources(self):
        self.session.remove()
        for p in reversed(self.patches):
            p.stop()
        self.engine.dispose()

    def add_row(self, row_id, module='HDMx', shift='current', prodgroup3='GROUP', dlcp='FF'):
        self.session.add(application.TestReport(
            id=row_id, year=2026, module=module, shift=shift,
            prodgroup3=prodgroup3, dlcp=dlcp, operation='123', is_deleted=False
        ))
        self.session.commit()

    def test_deletes_all_group_rows_and_preserves_other_groups(self):
        self.add_row(1)
        self.add_row(2, dlcp='UX')
        self.add_row(3, dlcp='FF')  # Older versions must not reappear.
        self.add_row(4, prodgroup3='OTHER')
        self.add_row(5, module='STHI')
        self.add_row(6, shift='previous')

        response = self.client.post('/api/test/delete-group', json={'id': 1})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['deleted_count'], 3)
        self.assertEqual(
            [self.session.get(application.TestReport, i).is_deleted for i in range(1, 7)],
            [True, True, True, False, False, False]
        )
        self.mocks[3].assert_called_once_with(2026, 'current', 'GROUP', 'tester')
        self.mocks[4].assert_called_once_with(2026, 'current', 'GROUP', 'tester')
        self.mocks[5].assert_not_called()

    def test_sthi_syncs_mark_and_rejects_old_shift(self):
        self.add_row(1, module='STHI')
        self.add_row(2, module='STHI', shift='previous')
        denied = self.client.post('/api/test/delete-group', json={'id': 2})
        self.assertEqual(denied.status_code, 403)
        self.assertFalse(self.session.get(application.TestReport, 2).is_deleted)

        response = self.client.post('/api/test/delete-group', json={'id': 1})
        self.assertEqual(response.status_code, 200)
        self.mocks[5].assert_called_once_with(2026, 'current', 'GROUP', 'tester')
        self.mocks[3].assert_not_called()
        self.mocks[4].assert_not_called()

    def test_invalid_or_non_group_row_is_rejected(self):
        self.add_row(1, module='BI')
        for payload, status in [({}, 400), ({'id': 'bad'}, 400), ({'id': 99}, 404), ({'id': 1}, 400)]:
            with self.subTest(payload=payload):
                response = self.client.post('/api/test/delete-group', json=payload)
                self.assertEqual(response.status_code, status)
        self.assertFalse(self.session.get(application.TestReport, 1).is_deleted)


if __name__ == '__main__':
    unittest.main()
