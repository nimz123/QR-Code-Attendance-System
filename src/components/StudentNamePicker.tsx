import React, { useState } from 'react';
import { CheckCircle, Search, User } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Student } from '../types';
import {
  compressImageFile,
  saveStudentPhotoGlobal,
  readStudentPhotoGlobal
} from './photoSync';

interface StudentNamePickerProps {
  studentsList: Student[];
  selectedStudentId: string;
  onSelectStudent: (studentId: string) => void;
  onUpdateStudentPhoto?: (studentId: string, photoUrl: string) => void;
}

export default function StudentNamePicker({
  studentsList,
  selectedStudentId,
  onSelectStudent,
  onUpdateStudentPhoto
}: StudentNamePickerProps) {
  const [studentSearch, setStudentSearch] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const getStudentCode = (st: Student) =>
    String((st as any).studentCode || st.id || '').trim();

  const getUniqueKey = (st: Student, idx: number) =>
    String((st as any).recordId || `${st.id}-${idx}`);

  const selectedStudent = studentsList.find(
    (s) => s.id === selectedStudentId || getStudentCode(s) === selectedStudentId
  );

  const query = studentSearch.trim().toLowerCase();

  const filteredStudents = studentsList.filter((student) => {
    if (!query) return true;
    return (
      String(student.name || '').toLowerCase().includes(query) ||
      String(student.id || '').toLowerCase().includes(query) ||
      getStudentCode(student).toLowerCase().includes(query)
    );
  });

  const activePhotoUrl = selectedStudent
    ? selectedStudent.photoUrl || readStudentPhotoGlobal(selectedStudent)
    : '';

  const applyPhotoUpdate = (student: Student, nextPhoto: string) => {
    const targetId = getStudentCode(student) || student.id;

    if (nextPhoto) {
      saveStudentPhotoGlobal(student, nextPhoto);
    } else if (typeof window !== 'undefined') {
      try {
        const stId = String(targetId || '').trim().toLowerCase();
        const stName = String(student.name || '').trim().toLowerCase();
        for (const k of [stId, stName].filter(Boolean)) {
          localStorage.removeItem(`student_photo_${k}`);
        }
        const rawMap = localStorage.getItem('student_photos_map');
        if (rawMap) {
          const parsed = JSON.parse(rawMap);
          if (parsed && typeof parsed === 'object') {
            const nextMap = { ...parsed };
            for (const k of [stId, stName].filter(Boolean)) {
              delete nextMap[k];
            }
            localStorage.setItem('student_photos_map', JSON.stringify(nextMap));
          }
        }
        window.dispatchEvent(
          new CustomEvent('student-profile-updated', {
            detail: { id: targetId, name: student.name, photoUrl: '' }
          })
        );
      } catch {}
    }

    if (onUpdateStudentPhoto) {
      onUpdateStudentPhoto(targetId, nextPhoto);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedStudent) return;

    if (file.size > 4 * 1024 * 1024) {
      alert('File is too large. Max size is 4MB.');
      return;
    }

    setUploadingPhoto(true);
    try {
      const compressed = await compressImageFile(file, 180, 0.55);
      applyPhotoUpdate(selectedStudent, compressed);
    } catch {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string') {
          applyPhotoUpdate(selectedStudent, reader.result);
        }
      };
      reader.readAsDataURL(file);
    } finally {
      setUploadingPhoto(false);
    }
  };

  return (
    <>
      <div className="space-y-2 relative">
        <label className="text-xs font-bold text-gray-500 uppercase tracking-wider flex items-center gap-1">
          <User size={14} className="text-gray-400" />
          <span>2. Select Your Name</span>
        </label>

        <div className="relative">
          <div className="relative">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400"
            />
            <input
              id="student-name-search"
              type="text"
              placeholder={
                selectedStudent
                  ? `${selectedStudent.name} (${getStudentCode(selectedStudent)})`
                  : 'Type to search your name or ID...'
              }
              value={studentSearch}
              onFocus={() => setIsDropdownOpen(true)}
              onChange={(e) => {
                setStudentSearch(e.target.value);
                setIsDropdownOpen(true);
              }}
              className="w-full bg-gray-50 border border-gray-200 rounded-xl pl-10 pr-24 py-3 text-sm text-gray-800 placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition"
            />
            {selectedStudentId && (
              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs bg-indigo-100 text-indigo-700 font-semibold px-2 py-0.5 rounded-md">
                Selected
              </span>
            )}
          </div>

          <AnimatePresence>
            {isDropdownOpen && (
              <motion.div
                initial={{ opacity: 0, y: -5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                className="absolute z-20 w-full bg-white border border-gray-200 mt-1.5 rounded-xl shadow-lg max-h-48 overflow-y-auto divide-y divide-gray-50"
              >
                {filteredStudents.length === 0 ? (
                  <div className="px-4 py-3 text-xs text-gray-400 italic">
                    No students found matching &ldquo;{studentSearch}&rdquo;
                  </div>
                ) : (
                  filteredStudents.map((student, idx) => {
                    const code = getStudentCode(student);
                    const isSelected =
                      selectedStudentId === student.id || selectedStudentId === code;

                    return (
                      <button
                        key={getUniqueKey(student, idx)}
                        type="button"
                        id={`dropdown-student-item-${getUniqueKey(student, idx)}`}
                        onClick={() => {
                          onSelectStudent(code || student.id);
                          setStudentSearch('');
                          setIsDropdownOpen(false);
                        }}
                        className={`w-full text-left px-4 py-2.5 text-xs font-medium hover:bg-gray-50 transition-colors flex items-center justify-between cursor-pointer ${
                          isSelected ? 'bg-indigo-50/50 text-indigo-700' : 'text-gray-700'
                        }`}
                      >
                        <span>
                          {student.name}{' '}
                          <span className="text-gray-400 font-normal">({code})</span>
                        </span>
                        {isSelected && <CheckCircle size={14} className="text-indigo-600" />}
                      </button>
                    );
                  })
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {isDropdownOpen && (
          <div className="fixed inset-0 z-10" onClick={() => setIsDropdownOpen(false)} />
        )}
      </div>

      {selectedStudentId && selectedStudent && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          className="bg-gray-50 border border-gray-100 rounded-2xl p-4 space-y-3"
        >
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-white border border-gray-200 flex items-center justify-center overflow-hidden shrink-0">
              {activePhotoUrl ? (
                <img
                  src={activePhotoUrl}
                  alt={selectedStudent.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <User className="text-gray-400" size={20} />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">
                Your Profile Picture
              </span>
              <p className="text-xs text-gray-500 font-semibold truncate">
                {uploadingPhoto
                  ? 'Compressing and saving photo...'
                  : activePhotoUrl
                  ? 'Your photo is configured'
                  : 'Add your photo to your profile (Optional)'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="cursor-pointer bg-white hover:bg-gray-50 text-indigo-600 border border-indigo-200 font-bold text-xs px-3 py-1.5 rounded-xl transition shadow-2xs">
                <span>
                  {uploadingPhoto ? 'Saving...' : activePhotoUrl ? 'Change' : 'Upload'}
                </span>
                <input
                  id="student-photo-upload-input"
                  type="file"
                  accept="image/*"
                  disabled={uploadingPhoto}
                  className="hidden"
                  onChange={handleFileChange}
                />
              </label>
              {activePhotoUrl && (
                <button
                  id="btn-remove-student-photo"
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={() => applyPhotoUpdate(selectedStudent, '')}
                  className="bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 font-bold text-xs px-2.5 py-1.5 rounded-xl transition cursor-pointer"
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </>
  );
}